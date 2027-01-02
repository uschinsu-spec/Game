"""
asset_kit.py - Reusable low-poly game asset toolkit for Blender 5.x driven by rust-blender-mcp.

Usage inside a running Blender (native MCP `exec` with BMCP_EXEC=full, or
`node scripts/blender-mcp-call.mjs --exec full --py-file ...`):

    import sys
    AK_DIR = r"C:\\Users\\nguye\\Desktop\\Game\\Game\\scripts\\blender"
    if AK_DIR not in sys.path:
        sys.path.insert(0, AK_DIR)
    import asset_kit as ak

ALL `*_three` / `box3` / `cyl3` / `cone3` / `sphere3` / `torus3` / `pos_three` parameters use
THREE.JS GAME COORDINATES:
    +X = Right, +Y = Up, +Z = Forward (character/monster faces +Z), ground = y 0.
    size for box3 = (width_x, height_y, depth_z).
    rot for *_three = Euler degrees (rx, ry, rz) in Three.js 'XYZ' convention (R = Rx @ Ry @ Rz).
    Left side = -X, Right side = +X (matches PlayerSkeleton & PlayerAnimator).

Raw helpers (box/cyl/cone/sphere/torus/poly) take native Blender coordinates (x, -z_three, y_three).
Export with `export_glb(..., animations=...)` -> Y-up, extras (userData.bodyRegion), NLA_TRACKS.
"""

import math
import os
import json
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

FPS = 30

PLAYER_ANIM_STATES = [
    "Idle", "Walk", "Run", "TurnLeft", "TurnRight",
    "RideIdle", "RideMove", "Mount", "Dismount",
    "Cast", "SkillCast", "Hit", "Death", "Revive",
]

SECONDARY_BONES = ("Hair", "Robe", "Cape", "Ribbon")

# Matrix mapping a Three.js direction/position vector -> Blender vector: (tx, ty, tz) -> (tx, -tz, ty)
M_T2B = Matrix(((1.0, 0.0, 0.0), (0.0, 0.0, -1.0), (0.0, 1.0, 0.0)))
M_B2T = M_T2B.transposed()

# Bone head positions in Three.js space, matching PlayerSkeleton.buildProceduralHumanoidRig().
HUMANOID_JOINTS_THREE = {
    "Root": (0.0, 0.0, 0.0),
    "Hips": (0.0, 0.88, 0.0),
    "Spine": (0.0, 1.04, 0.0),
    "Chest": (0.0, 1.38, 0.0),
    "Neck": (0.0, 1.68, 0.0),
    "Head": (0.0, 1.82, 0.0),
    "LeftShoulder": (-0.28, 1.58, 0.0),
    "LeftUpperArm": (-0.36, 1.58, 0.0),
    "LeftForearm": (-0.36, 1.26, 0.0),
    "LeftHand": (-0.36, 1.00, 0.0),
    "RightShoulder": (0.28, 1.58, 0.0),
    "RightUpperArm": (0.36, 1.58, 0.0),
    "RightForearm": (0.36, 1.26, 0.0),
    "RightHand": (0.36, 1.00, 0.0),
    "LeftUpperLeg": (-0.13, 0.80, 0.0),
    "LeftLowerLeg": (-0.13, 0.38, 0.0),
    "LeftFoot": (-0.13, 0.02, 0.04),
    "LeftToe": (-0.13, 0.00, 0.16),
    "RightUpperLeg": (0.13, 0.80, 0.0),
    "RightLowerLeg": (0.13, 0.38, 0.0),
    "RightFoot": (0.13, 0.02, 0.04),
    "RightToe": (0.13, 0.00, 0.16),
    "Robe": (0.0, 0.83, 0.0),
    "Ribbon": (0.0, 1.43, -0.24),
    "Cape": (0.0, 1.56, -0.20),
    "Hair": (0.0, 1.98, -0.04),
}

# Mirrors PlayerSkeleton.SOCKET_PARENT_BONE (bone + local Three.js offset)
SOCKET_OFFSETS_THREE = {
    "Socket_Head": ("Head", (0.0, 0.24, 0.0)),
    "Socket_LeftHand": ("LeftHand", (0.0, -0.06, 0.06)),
    "Socket_RightHand": ("RightHand", (0.0, -0.06, 0.08)),
    "Socket_Back": ("Chest", (0.0, 0.14, -0.22)),
    "Socket_Waist": ("Hips", (0.0, -0.02, 0.18)),
    "Socket_ShoulderLeft": ("LeftShoulder", (-0.08, 0.06, 0.0)),
    "Socket_ShoulderRight": ("RightShoulder", (0.08, 0.06, 0.0)),
    "Socket_FloatingArtifact": ("Chest", (0.0, 0.42, -0.58)),
}


# ---------------------------------------------------------------------------
# Coordinate conversion
# ---------------------------------------------------------------------------

def from_three(x, y=None, z=None):
    """Three.js (x, y, z) -> Blender (x, -z, y). Also accepts a 3-sequence."""
    if y is None:
        x, y, z = x[0], x[1], x[2]
    return (float(x), -float(z), float(y))


def to_three(v_blender):
    return (float(v_blender[0]), float(v_blender[2]), -float(v_blender[1]))


def three_euler_to_blender_matrix(rot_three_deg):
    """Three.js Euler 'XYZ' degrees -> Blender 3x3 rotation matrix."""
    rx, ry, rz = (math.radians(float(a)) for a in rot_three_deg)
    rt = Matrix.Rotation(rx, 3, "X") @ Matrix.Rotation(ry, 3, "Y") @ Matrix.Rotation(rz, 3, "Z")
    return M_T2B @ rt @ M_T2B.transposed()


def three_vec_to_blender_dir(v_three):
    return M_T2B @ Vector(v_three)


# ---------------------------------------------------------------------------
# Scene & Materials
# ---------------------------------------------------------------------------

def reset_scene(fps=FPS):
    """Removes all objects and orphaned meshes/armatures/actions, sets metric units & FPS."""
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for store in (bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.cameras, bpy.data.lights):
        for block in list(store):
            if block.users == 0:
                store.remove(block)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = 30
    scene.frame_set(1)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_color, linear=True, alpha=1.0):
    h = (hex_color or "#ffffff").lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    if linear:
        r, g, b = srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)
    return (r, g, b, alpha)


def mat(name, hex_color, metallic=0.0, roughness=0.75, emission=None, emission_strength=0.0, alpha=1.0, double_sided=False):
    """Create/update a glTF-compatible Principled BSDF material (-> MeshStandardMaterial in game)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    m.diffuse_color = hex_rgba(hex_color, linear=False, alpha=alpha)
    m.metallic = metallic
    m.roughness = roughness
    m.use_backface_culling = not double_sided

    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        m.node_tree.nodes.clear()
        bsdf = m.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        out = m.node_tree.nodes.new("ShaderNodeOutputMaterial")
        m.node_tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    def set_in(names, value):
        for n in names:
            if n in bsdf.inputs:
                bsdf.inputs[n].default_value = value
                return

    set_in(["Base Color"], hex_rgba(hex_color, linear=True, alpha=alpha))
    set_in(["Metallic"], float(metallic))
    set_in(["Roughness"], float(roughness))
    set_in(["Alpha"], float(alpha))
    if emission:
        set_in(["Emission Color", "Emission"], hex_rgba(emission, linear=True, alpha=1.0))
        set_in(["Emission Strength"], float(emission_strength if emission_strength > 0 else 1.0))
    else:
        set_in(["Emission Strength"], 0.0)
    if alpha < 0.999:
        for prop, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            if hasattr(m, prop):
                try:
                    setattr(m, prop, val)
                except Exception:
                    pass
    return m


# ---------------------------------------------------------------------------
# Mesh construction (raw Blender local coords)
# ---------------------------------------------------------------------------

def _finish_mesh(name, verts_b, faces, material=None, smooth=False, loc_b=(0, 0, 0), rot_euler_b=(0, 0, 0), parent=None, pivot_b=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    px, py, pz = pivot_b
    pv = [(v[0] - px, v[1] - py, v[2] - pz) for v in verts_b]
    mesh.from_pydata(pv, [], [tuple(f) for f in faces])
    mesh.update()

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()

    for pf in mesh.polygons:
        pf.use_smooth = bool(smooth)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    # Location parameter is world position of the pivot point.
    rot_m = Euler(rot_euler_b, "XYZ").to_matrix()
    obj.rotation_euler = rot_euler_b
    origin_b = Vector(loc_b) + rot_m @ Vector(pivot_b)
    obj.location = origin_b
    if material is not None:
        mesh.materials.append(material)
    if parent is not None:
        obj.parent = parent
    return obj


def box(name, size=(0.2, 0.2, 0.2), loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot=(0, 0, 0), bevel=0.0):
    """Raw Blender box. rot in degrees (Blender XYZ Euler)."""
    sx, sy, sz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    v = [(-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
         (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    rot_b = tuple(math.radians(a) for a in rot)
    obj = _finish_mesh(name, v, f, material, False, loc, rot_b, parent, pivot)
    if bevel and bevel > 0:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * 0.4), segments=1)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def cyl(name, r_bottom=0.2, r_top=None, height=0.5, segments=8, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot=(0, 0, 0), smooth=False):
    """Raw Blender cylinder along local Z (r_top=None -> equal; r_top=0 -> cone)."""
    if r_top is None:
        r_top = r_bottom
    r_top, r_bottom, h = max(0.0, float(r_top)), max(0.0, float(r_bottom)), float(height)
    verts, faces = [], []
    has_top, has_bot = r_top > 1e-5, r_bottom > 1e-5
    for i in range(segments):
        a = 2.0 * math.pi * i / segments
        verts.append((r_bottom * math.cos(a), r_bottom * math.sin(a), -h * 0.5))
    if has_top:
        top_start = len(verts)
        for i in range(segments):
            a = 2.0 * math.pi * i / segments
            verts.append((r_top * math.cos(a), r_top * math.sin(a), h * 0.5))
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((i, j, top_start + j, top_start + i))
        faces.append(tuple(range(top_start, top_start + segments)))
    else:
        apex = len(verts)
        verts.append((0, 0, h * 0.5))
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((i, j, apex))
    if has_bot:
        faces.append(tuple(reversed(range(segments))))
    rot_b = tuple(math.radians(a) for a in rot)
    return _finish_mesh(name, verts, faces, material, smooth, loc, rot_b, parent, pivot)


def cone(name, radius=0.2, height=0.5, segments=6, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot=(0, 0, 0)):
    return cyl(name, r_bottom=radius, r_top=0.0, height=height, segments=segments, loc=loc, rot=rot, material=material, parent=parent, pivot=pivot)


def _icosahedron(subdiv=1):
    t = (1.0 + math.sqrt(5.0)) / 2.0
    base_v = [Vector(p).normalized() for p in [
        (-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0),
        (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t),
        (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1),
    ]]
    verts = [tuple(v) for v in base_v]
    faces = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11),
             (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
             (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9),
             (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    for _ in range(max(0, subdiv - 1)):
        cache = {}

        def mid(a, b):
            key = (min(a, b), max(a, b))
            if key in cache:
                return cache[key]
            m = (Vector(verts[a]) + Vector(verts[b])).normalized()
            verts.append(tuple(m))
            idx = len(verts) - 1
            cache[key] = idx
            return idx

        nf = []
        for a, b, c in faces:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            nf.extend([(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)])
        faces = nf
    return verts, faces


def sphere(name, radius=0.2, loc=(0, 0, 0), scale=(1, 1, 1), material=None, parent=None, subdiv=1, smooth=False, pivot=(0, 0, 0)):
    v, f = _icosahedron(subdiv)
    verts = [(p[0] * radius * scale[0], p[1] * radius * scale[1], p[2] * radius * scale[2]) for p in v]
    return _finish_mesh(name, verts, f, material, smooth, loc, (0, 0, 0), parent, pivot)


def torus(name, major_r=0.3, minor_r=0.03, major_seg=20, minor_seg=6, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, local_three_xy=False):
    """Torus. By default ring lies in Blender XY plane. If local_three_xy=True, ring vertices are
    placed in Three.js local XY plane (Blender local XZ plane) so with rot=(-90,0,0) in Blender
    (Three rotation.x = -pi/2) spinning .rotation.z rotates flat around world Y."""
    verts, faces = [], []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        ca, sa = math.cos(a), math.sin(a)
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            rr = major_r + minor_r * math.cos(b)
            if local_three_xy:
                verts.append((rr * ca, -minor_r * math.sin(b), rr * sa))
            else:
                verts.append((rr * ca, rr * sa, minor_r * math.sin(b)))
    for i in range(major_seg):
        for j in range(minor_seg):
            i2, j2 = (i + 1) % major_seg, (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    rot_b = tuple(math.radians(a) for a in rot)
    return _finish_mesh(name, verts, faces, material, False, loc, rot_b, parent)


def poly(name, verts_b, faces, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, smooth=False):
    return _finish_mesh(name, verts_b, faces, material, smooth, loc, tuple(math.radians(a) for a in rot), parent)


# ---------------------------------------------------------------------------
# Mesh construction in Three.js game coordinates (RECOMMENDED for prompts)
# ---------------------------------------------------------------------------

def _from_three_local_verts(verts_t):
    return [tuple(M_T2B @ Vector(v)) for v in verts_t]


def _place_three(obj, pos_three, rot_three, parent):
    """Place an object built in Three.js local coordinates at pos_three/rot_three.
    If parent is None -> world placement. If parent given -> local placement relative to parent
    (parent is expected to have identity Blender rotation, e.g. root Empty / socket Empty)."""
    rb = three_euler_to_blender_matrix(rot_three).to_euler("XYZ")
    pb = from_three(pos_three)
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = pb
    obj.rotation_euler = rb
    return obj


def box3(name, size=(0.2, 0.2, 0.2), pos=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot=(0, 0, 0)):
    """Box with Three.js size=(width_x, height_y, depth_z), pos=(x,y,z), pivot offset in Three local space."""
    sx, sy, sz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    v = [(-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
         (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    # Apply -pivot in Three local coords first so object origin sits at pivot
    pv = [(vx - pivot[0], vy - pivot[1], vz - pivot[2]) for (vx, vy, vz) in v]
    vb = _from_three_local_verts(pv)
    pb = from_three(pivot)  # pivot offset in Blender local axes for unrotated placement
    rot_m_b = three_euler_to_blender_matrix(rot)
    pos_b = Vector(from_three(pos)) + rot_m_b @ Vector(pb)
    obj = _finish_mesh(name, vb, f, material, False, tuple(pos_b), rot_m_b.to_euler("XYZ"))
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.location = pos_b
        obj.rotation_euler = rot_m_b.to_euler("XYZ")
    return obj


def _cyl_verts_three(r_bottom, r_top, height, segments, axis="y", pivot=(0, 0, 0)):
    """Vertices in Three local space for a cylinder/cone; axis='y' (vertical up) or 'z' (forward)."""
    r_top = r_bottom if r_top is None else r_top
    r_top, r_bottom = max(0.0, float(r_top)), max(0.0, float(r_bottom))
    h = float(height)
    verts, faces = [], []
    has_top, has_bot = r_top > 1e-5, r_bottom > 1e-5

    def pt(r, a, half):
        c, s = r * math.cos(a), r * math.sin(a)
        if axis == "y":
            return (c, half, s)
        # axis == 'z': bottom at z=-half, top at z=+half (forward)
        return (c, s, half)

    for i in range(segments):
        verts.append(pt(r_bottom, 2.0 * math.pi * i / segments, -h * 0.5))
    if has_top:
        ts = len(verts)
        for i in range(segments):
            verts.append(pt(r_top, 2.0 * math.pi * i / segments, h * 0.5))
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((i, j, ts + j, ts + i))
        faces.append(tuple(range(ts, ts + segments)))
    else:
        apex = len(verts)
        verts.append(pt(0.0, 0.0, h * 0.5))
        for i in range(segments):
            faces.append((i, (i + 1) % segments, apex))
    if has_bot:
        faces.append(tuple(reversed(range(segments))))
    pv = [(x - pivot[0], y - pivot[1], z - pivot[2]) for (x, y, z) in verts]
    return _from_three_local_verts(pv), faces


def cyl3(name, r_bottom=0.2, r_top=None, height=0.5, segments=8, pos=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, axis="y", pivot=(0, 0, 0), smooth=False):
    """Cylinder/cone in Three.js space. axis='y' stands upright (+Y); axis='z' points forward (+Z)."""
    vb, f = _cyl_verts_three(r_bottom, r_top, height, segments, axis=axis, pivot=pivot)
    rot_m_b = three_euler_to_blender_matrix(rot)
    pos_b = Vector(from_three(pos)) + rot_m_b @ Vector(from_three(pivot))
    obj = _finish_mesh(name, vb, f, material, smooth, tuple(pos_b), rot_m_b.to_euler("XYZ"))
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.location = pos_b
        obj.rotation_euler = rot_m_b.to_euler("XYZ")
    return obj


def cone3(name, radius=0.2, height=0.5, segments=6, pos=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, axis="y", pivot=(0, 0, 0)):
    return cyl3(name, r_bottom=radius, r_top=0.0, height=height, segments=segments, pos=pos, rot=rot, material=material, parent=parent, axis=axis, pivot=pivot)


def sphere3(name, radius=0.2, pos=(0, 0, 0), scale=(1, 1, 1), material=None, parent=None, subdiv=1, smooth=False):
    """Ico-sphere in Three.js space: scale=(sx_x, sy_y, sz_z) in Three axes."""
    v, f = _icosahedron(subdiv)
    verts_t = [(p[0] * radius * scale[0], p[1] * radius * scale[1], p[2] * radius * scale[2]) for p in v]
    vb = _from_three_local_verts(verts_t)
    obj = _finish_mesh(name, vb, f, material, smooth, from_three(pos))
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.location = from_three(pos)
    return obj


def torus3(name, major_r=0.3, minor_r=0.03, pos=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, major_seg=20, minor_seg=6):
    """Torus lying flat (in Three.js XZ plane, hole along Y) by default; pass rot=(90,0,0) to stand upright facing Z."""
    verts_t, faces = [], []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        ca, sa = math.cos(a), math.sin(a)
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            rr = major_r + minor_r * math.cos(b)
            # Three local ring in XZ plane, tube height along Y
            verts_t.append((rr * ca, minor_r * math.sin(b), rr * sa))
    for i in range(major_seg):
        for j in range(minor_seg):
            i2, j2 = (i + 1) % major_seg, (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    vb = _from_three_local_verts(verts_t)
    obj = _finish_mesh(name, vb, faces, material, False, from_three(pos), three_euler_to_blender_matrix(rot).to_euler("XYZ"))
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.location = from_three(pos)
        obj.rotation_euler = three_euler_to_blender_matrix(rot).to_euler("XYZ")
    return obj


def empty(name, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, size=0.1, loc_three=None):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = size
    bpy.context.collection.objects.link(obj)
    obj.location = from_three(loc_three) if loc_three is not None else loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
    return obj


def body_region(obj, region):
    """Tag mesh with bodyRegion custom prop -> exports to Three.js userData.bodyRegion."""
    obj["bodyRegion"] = region
    return obj


def set_parent_keep_world(child, parent):
    bpy.context.view_layer.update()
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    child.matrix_world = mw
    bpy.context.view_layer.update()
    return child


def mirror_x(obj, name=None):
    """Mirror a mesh across world X=0 with outward normals and positive determinant transform."""
    me = obj.data
    verts = [(-v.co.x, v.co.y, v.co.z) for v in me.vertices]
    faces = [tuple(reversed(list(pf.vertices))) for pf in me.polygons]
    m2 = bpy.data.meshes.new((name or obj.name + "_Mirror") + "_Mesh")
    m2.from_pydata(verts, [], faces)
    m2.update()
    bm = bmesh.new()
    bm.from_mesh(m2)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(m2)
    bm.free()
    for slot in me.materials:
        m2.materials.append(slot)
    dup = bpy.data.objects.new(name or (obj.name + "_Mirror"), m2)
    bpy.context.collection.objects.link(dup)
    for p_orig, p_new in zip(me.polygons, m2.polygons):
        p_new.use_smooth = p_orig.use_smooth
    bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    S = Matrix(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    # Mesh vertices were mirrored by S, so object world basis is S @ mw @ S (det = +1).
    dup_world = S @ mw @ S
    dup.parent = obj.parent
    dup.parent_type = obj.parent_type
    if obj.parent_type == "BONE":
        dup.parent_bone = obj.parent_bone
    dup.matrix_parent_inverse = obj.matrix_parent_inverse.copy()
    bpy.context.view_layer.update()
    dup.matrix_world = dup_world
    bpy.context.view_layer.update()
    return dup


def join_meshes(objs, name, parent=None):
    objs = [o for o in objs if o is not None and o.type == "MESH"]
    if not objs:
        return None
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    out.data.name = name + "_Mesh"
    if parent is not None:
        out.parent = parent
    bpy.ops.object.select_all(action="DESELECT")
    return out


# ---------------------------------------------------------------------------
# Armature, skinning, bone attachments, sockets
# ---------------------------------------------------------------------------

def build_armature(name, bones):
    """Create armature from list of (bone_name, head_three, tail_three, parent_name_or_None, roll_dir_three_or_None)
    or dicts {name, head (three), tail (three), parent, roll_dir (three)}."""
    data = bpy.data.armatures.new(name + "_Data")
    arm = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(arm)
    arm.show_in_front = True
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    edb = data.edit_bones
    for spec in bones:
        if isinstance(spec, dict):
            bname, head_t, tail_t = spec["name"], spec["head"], spec["tail"]
            par, roll_t = spec.get("parent"), spec.get("roll_dir")
        else:
            bname, head_t, tail_t, par = spec[0], spec[1], spec[2], spec[3]
            roll_t = spec[4] if len(spec) > 4 else None
        eb = edb.new(bname)
        eb.head = from_three(head_t)
        eb.tail = from_three(tail_t)
        eb.use_connect = False
        if par:
            eb.parent = edb[par]
        d = Vector(from_three(tail_t)) - Vector(from_three(head_t))
        if d.length > 1e-6:
            d.normalize()
            if roll_t is not None:
                eb.align_roll(Vector(from_three(roll_t)))
            elif abs(d.z) > 0.75:
                # Mostly vertical bones: bone local Z = forward (-Y Blender -> +Z Three.js)
                eb.align_roll(Vector((0, -1, 0)))
            else:
                # Mostly horizontal bones: bone local Z = up (+Z Blender -> +Y Three.js)
                eb.align_roll(Vector((0, 0, 1)))
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.update()
    return arm


def bind_rigid(mesh_obj, arm, bone_name):
    """Rigid bind: 100% weight to bone_name, Armature modifier, parented to armature (world preserved)."""
    bpy.context.view_layer.update()
    mw = mesh_obj.matrix_world.copy()
    mesh_obj.parent = arm
    mesh_obj.parent_type = "OBJECT"
    mesh_obj.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    mesh_obj.matrix_world = mw
    mesh_obj.vertex_groups.clear()
    vg = mesh_obj.vertex_groups.get(bone_name) or mesh_obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(mesh_obj.data.vertices))), 1.0, "REPLACE")
    mod = mesh_obj.modifiers.get("Armature") or mesh_obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return mesh_obj


def attach_bone(obj, arm, bone_name, world_pos_three=None, world_rot_three=(0, 0, 0)):
    """Parent object/Empty to a bone with exact Blender world placement (and Three.js-aligned axes when world_rot_three=(0,0,0))."""
    bpy.context.view_layer.update()
    if world_pos_three is None:
        target_loc_b = obj.matrix_world.translation.copy()
    else:
        target_loc_b = Vector(from_three(world_pos_three))
    rb = three_euler_to_blender_matrix(world_rot_three).to_quaternion()
    desired_world_b = Matrix.LocRotScale(target_loc_b, rb, Vector((1.0, 1.0, 1.0)))

    obj.parent = arm
    obj.parent_type = "BONE"
    obj.parent_bone = bone_name
    obj.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    # Compute basis directly from current evaluated parent effective matrix
    parent_eff = obj.matrix_world.copy()
    obj.matrix_basis = parent_eff.inverted() @ desired_world_b
    bpy.context.view_layer.update()
    # One verification/correction pass using matrix_world setter (handles bone tail offset exactly)
    obj.matrix_world = desired_world_b
    bpy.context.view_layer.update()
    return obj


def bone_head_three(arm, bone_name):
    b = arm.data.bones.get(bone_name)
    if b is None:
        raise KeyError(f"Bone not found: {bone_name}")
    p = arm.matrix_world @ b.head_local
    return to_three(p)


def add_player_sockets(arm):
    """Create the 8 canonical Socket_* Empties attached to canonical bones with identity rest orientation in game space."""
    sockets = {}
    for sock_name, (bone_name, offset_t) in SOCKET_OFFSETS_THREE.items():
        head_t = bone_head_three(arm, bone_name)
        world_t = (head_t[0] + offset_t[0], head_t[1] + offset_t[1], head_t[2] + offset_t[2])
        e = empty(sock_name, loc=from_three(world_t), size=0.06)
        attach_bone(e, arm, bone_name, world_pos_three=world_t, world_rot_three=(0, 0, 0))
        sockets[sock_name] = e
    bpy.context.view_layer.update()
    return sockets


def bone_rest_three(arm, bone_name):
    """Returns (R_three_3x3, head_three_tuple): the bone's Three.js rest basis matrix and head position."""
    b = arm.data.bones[bone_name]
    m3 = b.matrix_local.to_3x3()
    cols = []
    for c in range(3):
        vb = m3.col[c]
        # to_three(v_blender) = (x, z, -y)
        cols.append(Vector((vb.x, vb.z, -vb.y)))
    r_three = Matrix((cols[0], cols[1], cols[2])).transposed()
    head = b.head_local
    return r_three, to_three(head)


_BONE_BASIS_CACHE = {}


def _canonical_bone_basis_b(bone_name):
    """Gets Blender bone local 3x3 basis matrix for a canonical humanoid bone (cached, uses temp armature)."""
    if bone_name in _BONE_BASIS_CACHE:
        return _BONE_BASIS_CACHE[bone_name]
    specs = {s["name"]: s for s in canonical_humanoid_bones()}
    if bone_name not in specs:
        raise KeyError(f"Unknown canonical bone: {bone_name}")
    temp_arm = build_armature("_TempBasisArmature", canonical_humanoid_bones())
    basis = temp_arm.data.bones[bone_name].matrix_local.to_3x3().copy()
    adata = temp_arm.data
    bpy.data.objects.remove(temp_arm, do_unlink=True)
    bpy.data.armatures.remove(adata)
    bpy.context.view_layer.update()
    _BONE_BASIS_CACHE[bone_name] = basis
    return basis


def bone_attachment_basis_three(bone_name, arm=None):
    if arm is not None:
        r_three, _ = bone_rest_three(arm, bone_name)
        return r_three
    mb = _canonical_bone_basis_b(bone_name)
    # Convert Blender bone basis columns to Three.js vectors (same rule as bone_rest_three)
    cols = []
    for c in range(3):
        vb = mb.col[c]
        cols.append(Vector((vb.x, vb.z, -vb.y)))
    return Matrix((cols[0], cols[1], cols[2])).transposed()


def bone_attachment_frame(name, bone_name, arm=None):
    """Creates a root-level Empty `frame` for static GLB pieces that PlayerEquipment adds DIRECTLY to a bone
    (e.g. `boots` slot adds GLB scene root to LeftFoot and a clone to RightFoot).

    Author child meshes with `parent=frame` using Three.js offsets relative to the bone joint
    (e.g. pos=(0, 0.02, 0.03) for a boot centered on the foot). Export ONLY `frame` + its children
    (NOT any armature). When the game adds the GLB to LeftFoot/RightFoot, pieces appear upright
    (+Y up, +Z forward) centered at the foot joint regardless of bone orientation.
    """
    r_three = bone_attachment_basis_three(bone_name, arm=arm)
    # Child local matrix in Three.js space = R_three^-1 (cancels bone rest rotation).
    m_frame_three = r_three.inverted().to_4x4()
    m_frame_b = M_T2B.to_4x4() @ m_frame_three @ M_B2T.to_4x4()

    att = bpy.data.objects.new(name, None)
    att.empty_display_type = "PLAIN_AXES"
    att.empty_display_size = 0.06
    bpy.context.collection.objects.link(att)
    att.matrix_parent_inverse = Matrix.Identity(4)
    att.matrix_basis = m_frame_b
    bpy.context.view_layer.update()
    return att


def segment3(name, p0, p1, r0, r1=None, segments=8, material=None, parent=None, smooth=False):
    """Tapered cylinder/cone connecting Two Three.js points p0 -> p1 (base radius r0 at p0, r1 at p1).
    When parent is given, p0/p1 are local Three offsets relative to parent (same as box3/cyl3)."""
    v0, v1 = Vector(p0), Vector(p1)
    d = v1 - v0
    length = max(1e-4, d.length)
    mid = (v0 + v1) * 0.5
    u = d.normalized() if length > 1e-5 else Vector((0, 1, 0))
    rt = Vector((0, 1, 0)).rotation_difference(u).to_matrix()
    rb = M_T2B @ rt @ M_T2B.transposed()
    vb, f = _cyl_verts_three(r0, r1, length, segments, axis="y")
    obj = _finish_mesh(name, vb, f, material, smooth, from_three(mid), rb.to_euler("XYZ"))
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.location = from_three(mid)
        obj.rotation_euler = rb.to_euler("XYZ")
    return obj


# ---------------------------------------------------------------------------
# Cultivator player template
# ---------------------------------------------------------------------------

def canonical_humanoid_bones():
    """Canonical 22 humanoid bones + 4 secondary cloth/hair bones matching PlayerSkeleton positions."""
    h = HUMANOID_JOINTS_THREE

    def spec(name, tail_three, parent, roll_dir=None):
        d = {"name": name, "head": h[name], "tail": tail_three, "parent": parent}
        if roll_dir is not None:
            d["roll_dir"] = roll_dir
        return d

    return [
        spec("Root", (0.0, 0.20, 0.0), None),
        spec("Hips", (0.0, 1.06, 0.0), "Root"),
        spec("Spine", (0.0, 1.22, 0.0), "Hips"),
        spec("Chest", (0.0, 1.52, 0.0), "Spine"),
        spec("Neck", (0.0, 1.68, 0.0), "Chest"),
        spec("Head", (0.0, 2.04, 0.0), "Neck"),
        spec("LeftShoulder", (-0.36, 1.58, 0.0), "Chest"),
        spec("LeftUpperArm", (-0.36, 1.26, 0.0), "LeftShoulder"),
        spec("LeftForearm", (-0.36, 1.00, 0.0), "LeftUpperArm"),
        spec("LeftHand", (-0.36, 0.88, 0.0), "LeftForearm"),
        spec("RightShoulder", (0.36, 1.58, 0.0), "Chest"),
        spec("RightUpperArm", (0.36, 1.26, 0.0), "RightShoulder"),
        spec("RightForearm", (0.36, 1.00, 0.0), "RightUpperArm"),
        spec("RightHand", (0.36, 0.88, 0.0), "RightForearm"),
        spec("LeftUpperLeg", (-0.13, 0.38, 0.0), "Hips"),
        spec("LeftLowerLeg", (-0.13, 0.04, 0.02), "LeftUpperLeg"),
        spec("LeftFoot", (-0.13, 0.02, 0.16), "LeftLowerLeg"),
        spec("LeftToe", (-0.13, 0.00, 0.26), "LeftFoot"),
        spec("RightUpperLeg", (0.13, 0.38, 0.0), "Hips"),
        spec("RightLowerLeg", (0.13, 0.04, 0.02), "RightUpperLeg"),
        spec("RightFoot", (0.13, 0.02, 0.16), "RightLowerLeg"),
        spec("RightToe", (0.13, 0.00, 0.26), "RightFoot"),
        # Secondary cloth/hair bones hang downward; roll_dir=(0,0,-1) in Three -> local Z = backward (-Z Three)
        # so positive rotation.x on them billows backward, matching PlayerAnimator.updateSecondaryBones.
        spec("Hair", (0.0, 1.56, -0.06), "Head", roll_dir=(0, 0, -1)),
        spec("Robe", (0.0, 0.38, 0.0), "Hips", roll_dir=(0, 0, -1)),
        spec("Cape", (0.0, 0.92, -0.22), "Chest", roll_dir=(0, 0, -1)),
        spec("Ribbon", (0.0, 1.00, -0.26), "Chest", roll_dir=(0, 0, -1)),
    ]


def _build_sword_mesh(name, blade_mat, trim_mat=None, length=1.02):
    """Build a single-material (or merged) spirit sword along Three.js +Z from grip origin (0,0,0)."""
    parts = []
    blade = box3(name + "_Blade", size=(0.065, 0.032, length * 0.82), pos=(0, 0, length * 0.48), material=blade_mat)
    tip = cone3(name + "_Tip", radius=0.042, height=length * 0.18, segments=4, pos=(0, 0, length * 0.94), axis="z", material=blade_mat)
    tip.scale.z = 0.55
    guard = box3(name + "_Guard", size=(0.24, 0.055, 0.055), pos=(0, 0, 0.07), material=trim_mat or blade_mat)
    hilt = cyl3(name + "_Hilt", r_bottom=0.024, r_top=0.024, height=0.18, segments=6, pos=(0, 0, -0.03), axis="z", material=blade_mat)
    parts.extend([blade, tip, guard, hilt])
    bpy.context.view_layer.update()
    sword = join_meshes(parts, name)
    # Move origin to exact world (0,0,0) without moving geometry
    bpy.context.view_layer.update()
    for v in sword.data.vertices:
        v.co = sword.matrix_world @ v.co
    sword.data.update()
    sword.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()
    return sword


def build_cultivator_player(palette=None, name="HeroArmature", with_default_weapon=True):
    """Complete rigged & skinned cultivator character:
    - 26 canonical + secondary bones at exact PlayerSkeleton joint positions
    - bodyRegion tags on all body meshes
    - 8 Socket_* empties with clean Three.js axes
    - DefaultWeaponMesh (single Mesh + MeshStandardMaterial) under Socket_RightHand
    - halo mesh at ground level that spins flat on .rotation.z
    Returns (arm, skinned_meshes, sockets_dict).
    """
    p = {
        "robe": "#1b6d67",
        "inner": "#e5dfd1",
        "trim": "#d8ad56",
        "skin": "#f1c7a6",
        "hair": "#1e2026",
        "metal": "#b7f5e8",
        "glow": "#46e0b8",
        "pants": "#2b2e36",
    }
    if palette:
        p.update(palette)

    m_robe = mat("Player_Robe", p["robe"], roughness=0.78)
    m_inner = mat("Player_Inner", p["inner"], roughness=0.85)
    m_trim = mat("Player_Trim", p["trim"], metallic=0.35, roughness=0.45)
    m_skin = mat("Player_Skin", p["skin"], roughness=0.8)
    m_hair = mat("Player_Hair", p["hair"], roughness=0.88)
    m_pants = mat("Player_Pants", p["pants"], roughness=0.82)
    m_sword = mat("Player_SwordGlow", p["metal"], metallic=0.55, roughness=0.25, emission=p["glow"], emission_strength=0.7)
    m_halo = mat("Player_Halo", p["glow"], roughness=0.5, emission=p["glow"], emission_strength=0.8, alpha=0.45)

    arm = build_armature(name, canonical_humanoid_bones())
    parts = []

    def part(o, bone, region=None):
        if region:
            body_region(o, region)
        parts.append((o, bone))
        return o

    # Torso, belt, inner robe front
    part(cyl3("Torso", r_bottom=0.27, r_top=0.24, height=0.50, segments=8, pos=(0, 1.31, 0), material=m_robe), "Chest", "torso")
    part(box3("InnerRobeFront", (0.17, 0.42, 0.05), (0, 1.28, 0.235), material=m_inner), "Chest", "torso")
    part(box3("CollarL", (0.08, 0.14, 0.04), (-0.062, 1.50, 0.235), (0, 0, 24), m_inner), "Chest", "torso")
    part(box3("CollarR", (0.08, 0.14, 0.04), (0.062, 1.50, 0.235), (0, 0, -24), m_inner), "Chest", "torso")

    # Lower robe skirt + belt on `legs` region (matches procedural robeMesh so wearing armor that hides
    # torso/arms never leaves a bare midriff gap between skirt and chestplate)
    part(cyl3("RobeSkirt", r_bottom=0.43, r_top=0.265, height=0.86, segments=8, pos=(0, 0.67, 0), material=m_robe), "Robe", "legs")
    part(cyl3("BeltSash", r_bottom=0.28, r_top=0.28, height=0.07, segments=8, pos=(0, 1.06, 0), material=m_trim), "Hips", "legs")
    part(box3("WaistJadePlaque", (0.10, 0.11, 0.035), (0, 1.04, 0.265), material=m_inner), "Hips", "legs")

    # Cape & ribbon on secondary bones (hanging outside back silhouette)
    part(box3("CapeCloth", (0.44, 0.58, 0.025), (0, 1.24, -0.29), material=m_robe), "Cape", "back")
    part(box3("RibbonTail", (0.10, 0.46, 0.02), (0, 1.20, -0.305), material=m_trim), "Ribbon", "back")

    # Neck, head, face, hair bun
    part(cyl3("NeckMesh", r_bottom=0.065, r_top=0.06, height=0.14, segments=6, pos=(0, 1.63, 0), material=m_skin), "Neck", "head")
    part(sphere3("HeadMesh", 0.17, (0, 1.86, 0.01), scale=(0.95, 1.06, 0.95), material=m_skin, subdiv=2), "Head", "head")
    part(sphere3("HairCap", 0.178, (0, 1.91, -0.03), scale=(1.0, 0.90, 1.0), material=m_hair, subdiv=2), "Head", "head")
    part(box3("Headband", (0.33, 0.035, 0.05), (0, 1.955, 0.115), (0, 0, 0), m_trim), "Head", "head")
    part(box3("EyeLeft", (0.034, 0.022, 0.02), (-0.058, 1.87, 0.168), material=m_hair), "Head", "head")
    part(box3("EyeRight", (0.034, 0.022, 0.02), (0.058, 1.87, 0.168), material=m_hair), "Head", "head")
    part(cyl3("HairBun", 0.072, 0.058, 0.17, segments=6, pos=(0, 2.10, -0.03), material=m_hair), "Head", "head")
    part(box3("HairPin", (0.25, 0.024, 0.024), (0, 2.11, -0.03), material=m_trim), "Head", "head")
    part(cyl3("Ponytail", r_bottom=0.012, r_top=0.055, height=0.44, segments=6, pos=(0, 1.80, -0.185), rot=(18, 0, 0), material=m_hair), "Hair", "head")

    # Arms & legs
    for side, sx in (("Left", -1), ("Right", 1)):
        x_arm = sx * 0.36
        part(box3(f"{side}Pauldron", (0.20, 0.13, 0.24), (x_arm, 1.59, 0), (0, 0, sx * -12), m_trim), f"{side}Shoulder", "arms")
        part(cyl3(f"{side}UpperSleeve", 0.088, 0.075, 0.30, segments=6, pos=(x_arm, 1.42, 0), material=m_robe), f"{side}UpperArm", "arms")
        part(cyl3(f"{side}Bracer", 0.072, 0.06, 0.25, segments=6, pos=(x_arm, 1.13, 0), material=m_inner), f"{side}Forearm", "arms")
        part(sphere3(f"{side}HandMesh", 0.06, (x_arm, 0.98, 0.01), material=m_skin, subdiv=1), f"{side}Hand", "arms")

        lx = sx * 0.13
        part(cyl3(f"{side}Thigh", 0.09, 0.08, 0.40, segments=6, pos=(lx, 0.60, 0), material=m_pants), f"{side}UpperLeg", "legs")
        part(cyl3(f"{side}Shin", 0.072, 0.06, 0.33, segments=6, pos=(lx, 0.21, 0.01), material=m_robe), f"{side}LowerLeg", "legs")
        part(box3(f"{side}Boot", (0.145, 0.10, 0.25), (lx, 0.05, 0.045), material=m_hair), f"{side}Foot", "feet")

    # Bind skinned body parts rigidly
    bound = []
    for o, bone in parts:
        bind_rigid(o, arm, bone)
        bound.append(o)

    sockets = add_player_sockets(arm)

    # Default spirit sword parented directly to Socket_RightHand (identity local -> extends along +Z forward)
    if with_default_weapon:
        sword = _build_sword_mesh("DefaultWeaponMesh", m_sword, trim_mat=None, length=1.05)
        socket_r = sockets["Socket_RightHand"]
        sword.parent = socket_r
        sword.parent_type = "OBJECT"
        sword.matrix_parent_inverse = Matrix.Identity(4)
        sword.location = (0, 0, 0)
        sword.rotation_euler = (0, 0, 0)
        body_region(sword, "weapon")

    # Ground halo: local Three XY ring with rotation.x = -pi/2 -> spins flat on .rotation.z
    halo = torus("halo", major_r=0.62, minor_r=0.022, major_seg=28, minor_seg=4, loc=(0, 0, 0.04), rot=(-90, 0, 0), material=m_halo, local_three_xy=True)

    bpy.context.view_layer.update()
    return arm, bound + [halo], sockets


# ---------------------------------------------------------------------------
# Player NLA animation clips (all 14 PlayerAnimState names)
# ---------------------------------------------------------------------------

def _apply_pose(arm, pose_dict):
    for pb in arm.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)
    for bname, vals in pose_dict.items():
        pb = arm.pose.bones.get(bname)
        if pb is None:
            continue
        if "rot" in vals:
            pb.rotation_euler = tuple(math.radians(a) for a in vals["rot"])
        if "loc" in vals:
            pb.location = vals["loc"]


def _make_nla_clip(arm, clip_name, duration_sec, pose_fn, loop=False, samples=12):
    total_frames = max(2, int(round(duration_sec * FPS)))
    act = bpy.data.actions.new(clip_name)
    arm.animation_data.action = act

    for s in range(samples + 1):
        u = s / float(samples)
        f = 1.0 + u * (total_frames - (1.0 if loop else 0.0))
        _apply_pose(arm, pose_fn(u))
        for pb in arm.pose.bones:
            if pb.name in SECONDARY_BONES:
                continue
            pb.keyframe_insert("rotation_euler", frame=f)
        hips = arm.pose.bones.get("Hips")
        if hips is not None:
            hips.keyframe_insert("location", frame=f)

    tr = arm.animation_data.nla_tracks.new()
    tr.name = clip_name
    strip = tr.strips.new(clip_name, 1, act)
    strip.name = clip_name
    arm.animation_data.action = None


def add_player_animations(arm):
    """Creates all 14 PlayerAnimState NLA tracks with exact names and durations matching ANIM_CONFIGS.
    Secondary bones (Hair, Robe, Cape, Ribbon) are intentionally NOT keyed because PlayerAnimator
    drives them procedurally after mixer.update on medium/high quality."""
    arm.animation_data_create()
    # Remove existing NLA tracks for clean regeneration
    for tr in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(tr)

    specs = {}

    def idle(u):
        w = math.sin(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, 0.012 * w, 0)},
            "Chest": {"rot": (2.0 * w, 0, 0)},
            "Head": {"rot": (1.5 * w, 3.0 * math.cos(u * 2 * math.pi), 0)},
            "RightUpperArm": {"rot": (4, 0, 6 + 1.5 * w)},
            "LeftUpperArm": {"rot": (4, 0, -6 - 1.5 * w)},
            "RightForearm": {"rot": (12, 0, 0)},
            "LeftForearm": {"rot": (12, 0, 0)},
        }
    specs["Idle"] = (2.0, True, idle)

    def walk(u):
        s = math.sin(u * 2 * math.pi)
        c = math.cos(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, 0.025 * abs(c), 0), "rot": (0, 0, -4 * s)},
            "Chest": {"rot": (5, 6 * s, 0)},
            "LeftUpperLeg": {"rot": (28 * s, 0, 0)},
            "RightUpperLeg": {"rot": (-28 * s, 0, 0)},
            "LeftLowerLeg": {"rot": (-max(0.0, -s) * 34 - 4, 0, 0)},
            "RightLowerLeg": {"rot": (-max(0.0, s) * 34 - 4, 0, 0)},
            "LeftUpperArm": {"rot": (-24 * s, 0, -5)},
            "RightUpperArm": {"rot": (24 * s, 0, 5)},
            "LeftForearm": {"rot": (20, 0, 0)},
            "RightForearm": {"rot": (20, 0, 0)},
        }
    specs["Walk"] = (0.8, True, walk)

    def run(u):
        s = math.sin(u * 2 * math.pi)
        c = math.cos(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, 0.05 * abs(c), 0), "rot": (8, 0, 0)},
            "Spine": {"rot": (10, 0, 0)},
            "Chest": {"rot": (5, 10 * s, 0)},
            "LeftUpperLeg": {"rot": (50 * s, 0, 0)},
            "RightUpperLeg": {"rot": (-50 * s, 0, 0)},
            "LeftLowerLeg": {"rot": (-max(0.0, -s) * 68 - 10, 0, 0)},
            "RightLowerLeg": {"rot": (-max(0.0, s) * 68 - 10, 0, 0)},
            "LeftUpperArm": {"rot": (-42 * s, 0, -8)},
            "RightUpperArm": {"rot": (42 * s, 0, 8)},
            "LeftForearm": {"rot": (58, 0, 0)},
            "RightForearm": {"rot": (58, 0, 0)},
        }
    specs["Run"] = (0.6, True, run)

    specs["TurnLeft"] = (0.5, True, lambda u: {"Hips": {"rot": (0, 0, 5)}, "Chest": {"rot": (0, 14 * math.sin(u * 2 * math.pi) + 10, -6)}})
    specs["TurnRight"] = (0.5, True, lambda u: {"Hips": {"rot": (0, 0, -5)}, "Chest": {"rot": (0, -14 * math.sin(u * 2 * math.pi) - 10, 6)}})

    def ride_pose(u, bob_amp):
        w = math.sin(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, bob_amp * abs(w), 0), "rot": (4, 0, 0)},
            "Spine": {"rot": (6 + 2 * w, 0, 0)},
            "LeftUpperLeg": {"rot": (62, 0, -16)},
            "RightUpperLeg": {"rot": (62, 0, 16)},
            "LeftLowerLeg": {"rot": (-58, 0, 0)},
            "RightLowerLeg": {"rot": (-58, 0, 0)},
            "LeftUpperArm": {"rot": (26, 0, -8)},
            "RightUpperArm": {"rot": (26, 0, 8)},
            "LeftForearm": {"rot": (22, 0, 0)},
            "RightForearm": {"rot": (22, 0, 0)},
        }
    specs["RideIdle"] = (1.8, True, lambda u: ride_pose(u, 0.015))
    specs["RideMove"] = (0.8, True, lambda u: ride_pose(u, 0.035))

    specs["Mount"] = (0.35, False, lambda u: {
        "Hips": {"loc": (0, 0.20 * u, 0), "rot": (4 * u, 0, 0)},
        "RightUpperLeg": {"rot": (30 + 32 * u, 0, 14 * u)},
        "LeftUpperLeg": {"rot": (62 * u, 0, -16 * u)},
        "LeftLowerLeg": {"rot": (-58 * u, 0, 0)},
        "RightLowerLeg": {"rot": (-58 * u, 0, 0)},
        "LeftUpperArm": {"rot": (26 * u, 0, -8)},
        "RightUpperArm": {"rot": (45 * u, 0, 8)},
        "RightForearm": {"rot": (25 * u, 0, 0)},
    })
    specs["Dismount"] = (0.3, False, lambda u: {
        "Hips": {"loc": (0, 0.20 * (1 - u), 0)},
        "LeftUpperLeg": {"rot": (60 * (1 - u), 0, -14 * (1 - u))},
        "RightUpperLeg": {"rot": (60 * (1 - u), 0, 14 * (1 - u))},
        "LeftUpperArm": {"rot": (30 * math.sin(u * math.pi), 0, -18 * math.sin(u * math.pi))},
        "RightUpperArm": {"rot": (30 * math.sin(u * math.pi), 0, 18 * math.sin(u * math.pi))},
    })

    def cast(u):
        k = math.sin(u * math.pi)
        return {
            "Chest": {"rot": (6 * k, -20 * k, 0)},
            "RightUpperArm": {"rot": (95 * k + 8, 0, 12 * k)},
            "RightForearm": {"rot": (12 * k, 0, 0)},
            "LeftUpperArm": {"rot": (32 * k, 0, -14 * k)},
        }
    specs["Cast"] = (0.28, False, cast)

    def skill_cast(u):
        k = math.sin(u * math.pi)
        return {
            "Spine": {"rot": (-6 * k, 0, 0)},
            "Chest": {"rot": (-8 * k, -24 * k, 0)},
            "LeftUpperArm": {"rot": (108 * k, 0, -18 * k)},
            "RightUpperArm": {"rot": (112 * k, 0, 18 * k)},
            "LeftForearm": {"rot": (18 * k, 0, 0)},
            "RightForearm": {"rot": (14 * k, 0, 0)},
            "Hips": {"loc": (0, -0.06 * k, 0)},
        }
    specs["SkillCast"] = (0.36, False, skill_cast)

    specs["Hit"] = (0.22, False, lambda u: {
        "Chest": {"rot": (-24 * math.sin(u * math.pi), 0, 8 * math.sin(u * math.pi))},
        "Head": {"rot": (-14 * math.sin(u * math.pi), 0, 0)},
        "LeftUpperArm": {"rot": (25 * math.sin(u * math.pi), 0, -20)},
        "RightUpperArm": {"rot": (25 * math.sin(u * math.pi), 0, 20)},
    })

    def death(u):
        e = min(1.0, u * 1.15)
        return {
            "Hips": {"loc": (0, -0.64 * e, 0), "rot": (-86 * e, 0, 0)},
            "Spine": {"rot": (-4 * e, 0, 0)},
            "LeftUpperLeg": {"rot": (0, 0, -7 * e)},
            "RightUpperLeg": {"rot": (0, 0, 7 * e)},
            "LeftLowerLeg": {"rot": (-6 * e, 0, 0)},
            "RightLowerLeg": {"rot": (-5 * e, 0, 0)},
            "LeftUpperArm": {"rot": (8 * e, 0, -28 * e)},
            "RightUpperArm": {"rot": (8 * e, 0, 28 * e)},
        }
    specs["Death"] = (0.6, False, death)
    specs["Revive"] = (0.45, False, lambda u: death((1.0 - u) * 0.9))

    for name, (dur, loop, fn) in specs.items():
        _make_nla_clip(arm, name, dur, fn, loop=loop, samples=16 if name in ("Walk", "Run") else 10)

    arm.animation_data.action = None
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    # Reset pose to rest for clean export previews
    _apply_pose(arm, {})
    bpy.context.view_layer.update()
    return [t.name for t in arm.animation_data.nla_tracks]


# ---------------------------------------------------------------------------
# Ready-to-use equipment builders (exact socket offsets used by PlayerEquipment)
# ---------------------------------------------------------------------------

TIER_COLORS = ["#a8e6cf", "#5ce1e6", "#ffd166", "#ff9f43", "#ee5253", "#a55eea", "#ffeaa7"]


def build_equipment_piece(kind, tier=1, color=None, accent=None):
    """Builds a static GLB equipment attachment ready to place in the right manifest folder.

    Returns (root_obj, meshes_list). Author conventions per `kind` (already baked in):
      weapon    -> outfits/weapon_tN.glb     : grip at (0,0,0), blade along +Z (Socket_RightHand)
      helmet    -> outfits/helmet_tN.glb     : xianxia hair crown around local origin (Socket_Head)
      armor     -> outfits/armor_tN.glb      : chest/pauldrons offset for Socket_Back (origin at chest-back)
      boots     -> outfits/boots_tN.glb      : upright symmetric boot via bone_attachment_frame (LeftFoot/RightFoot)
      necklace  -> accessories/necklace_tN.glb : jade belt pendant (Socket_Waist)
      ring      -> accessories/ring_tN.glb   : ring around local origin (Socket_LeftHand)
      artifact  -> artifacts/artifact_tN.glb : bagua mirror seal centered at origin, spins on rotation.z
    """
    t = max(1, min(7, int(tier)))
    col = color or TIER_COLORS[t - 1]
    acc = accent or "#d8ad56"
    m_main = mat(f"Eq_{kind}_t{t}_Main", col, metallic=0.32, roughness=0.35, emission=col, emission_strength=0.22)
    m_gold = mat(f"Eq_{kind}_t{t}_Gold", acc, metallic=0.55, roughness=0.32)
    meshes = []

    if kind == "weapon":
        root = empty(f"Equipment_weapon_t{t}", size=0.1)
        sw = _build_sword_mesh(f"Weapon_t{t}_Mesh", m_main, trim_mat=None, length=0.98 + t * 0.05)
        # _build_sword_mesh centers origin at world (0,0,0) with grip near z=0
        sw.parent = root
        sw.parent_type = "OBJECT"
        sw.matrix_parent_inverse = Matrix.Identity(4)
        sw.location = (0, 0, 0)
        sw.rotation_euler = (0, 0, 0)
        meshes.append(sw)
    elif kind == "helmet":
        root = empty(f"Equipment_helmet_t{t}", size=0.1)
        meshes.append(torus3("CrownCirclet", 0.16, 0.022, (0, 0.01, -0.03), material=m_gold, parent=root, major_seg=16, minor_seg=5))
        meshes.append(cyl3("CrownTopknotSleeve", 0.085, 0.075, 0.12, segments=8, pos=(0, 0.07, -0.03), material=m_main, parent=root))
        meshes.append(torus3("CrownTopRim", 0.078, 0.014, (0, 0.13, -0.03), material=m_gold, parent=root, major_seg=14, minor_seg=4))
        meshes.append(cone3("CrownFinial", 0.035, 0.12, segments=5, pos=(0, 0.21, -0.03), material=m_gold, parent=root))
        for i, (px, pz) in enumerate([(-0.14, -0.03), (0.14, -0.03), (0, -0.17)]):
            meshes.append(box3(f"CrownProng{i}", (0.028, 0.11, 0.028), (px, 0.07, pz), material=m_gold, parent=root))
        meshes.append(sphere3("CrownGem", 0.032, (0, 0.08, 0.055), material=m_main, parent=root, subdiv=1))
    elif kind == "armor":
        root = empty(f"Equipment_armor_t{t}", size=0.1)
        # Socket_Back is at world (0, 1.52, -0.22); offsets below are socket-local Three coords.
        meshes.append(cyl3("ChestPlate", r_bottom=0.32, r_top=0.29, height=0.60, segments=8, pos=(0, -0.13, 0.22), material=m_main, parent=root))
        meshes.append(box3("ChestTrimFront", (0.08, 0.48, 0.05), (0, -0.13, 0.485), material=m_gold, parent=root))
        meshes.append(box3("BackTrim", (0.22, 0.08, 0.05), (0, 0.05, -0.045), material=m_gold, parent=root))
        for sx, label in ((-1, "L"), (1, "R")):
            p = box3(f"ArmorPauldron{label}", (0.24, 0.14, 0.28), (sx * 0.34, 0.09, 0.22), (0, 0, sx * -14), m_gold, parent=root)
            meshes.append(p)
            meshes.append(cyl3(f"ArmorSleeve{label}", 0.085, 0.078, 0.26, segments=6, pos=(sx * 0.36, -0.09, 0.22), material=m_main, parent=root))
            meshes.append(box3(f"ArmorBracer{label}", (0.15, 0.22, 0.17), (sx * 0.36, -0.26, 0.22), (0, 0, sx * -8), m_main, parent=root))
    elif kind == "boots":
        # Symmetric around X so the same GLB (cloned once) fits both LeftFoot and RightFoot.
        frame = bone_attachment_frame(f"BootsFrame_t{t}", "LeftFoot")
        root = frame
        meshes.append(box3("BootBody", (0.17, 0.11, 0.28), (0, 0.04, 0.03), material=m_main, parent=frame))
        meshes.append(cyl3("BootCuff", 0.092, 0.098, 0.07, segments=8, pos=(0, 0.115, -0.01), material=m_gold, parent=frame))
        meshes.append(box3("BootToeCap", (0.17, 0.055, 0.09), (0, 0.025, 0.15), material=m_gold, parent=frame))
    elif kind == "necklace":
        root = empty(f"Equipment_necklace_t{t}", size=0.1)
        meshes.append(torus3("PendantCord", 0.11, 0.01, (0, 0.06, 0.10), (72, 0, 0), m_gold, parent=root, major_seg=14, minor_seg=4))
        meshes.append(box3("JadePendant", (0.085, 0.085, 0.03), (0, -0.04, 0.175), (0, 0, 45), m_main, parent=root))
        meshes.append(sphere3("PendantBead", 0.024, (0, 0.02, 0.16), material=m_gold, parent=root, subdiv=1))
    elif kind == "ring":
        root = empty(f"Equipment_ring_t{t}", size=0.05)
        meshes.append(torus3("RingBand", 0.048, 0.014, (0, 0, 0), (90, 0, 0), m_gold, parent=root, major_seg=12, minor_seg=4))
        meshes.append(sphere3("RingGem", 0.024, (0, 0.055, 0), material=m_main, parent=root, subdiv=1))
    elif kind == "artifact":
        root = empty(f"Equipment_artifact_t{t}", size=0.15)
        meshes.append(cyl3("BaguaDisc", 0.22, 0.22, 0.035, segments=16, pos=(0, 0, 0), axis="z", material=m_gold, parent=root))
        meshes.append(torus3("BaguaOuterRim", 0.235, 0.02, (0, 0, 0), (90, 0, 0), m_main, parent=root, major_seg=20, minor_seg=5))
        meshes.append(sphere3("BaguaCorePearl", 0.075, (0, 0, 0.025), scale=(1, 1, 0.6), material=m_main, parent=root, subdiv=2))
        for k in range(8):
            a = 2.0 * math.pi * k / 8.0
            deg = math.degrees(a)
            meshes.append(box3(f"Trigram{k}", (0.085, 0.024, 0.048), (0.155 * math.cos(a), 0.155 * math.sin(a), 0), (0, 0, deg + 90), m_main, parent=root))
    else:
        raise ValueError(f"Unknown equipment kind: {kind}")

    bpy.context.view_layer.update()
    return root, meshes


# ---------------------------------------------------------------------------
# Creature templates (mounts, spirit beasts, monsters) - Three.js space
# ---------------------------------------------------------------------------

def build_crane_mount(palette=None):
    """Spirit Cloud Crane mount with RideSeat, wing_left/wing_right hinges, and spin_ring aura.
    Export this root's hierarchy -> mounts/mount_tN.glb (game rule: isFlying = tier >= 4)."""
    p = {"feather": "#eef7f6", "wing": "#bfeef2", "accent": "#5ce1e6", "beak": "#e3b448", "crest": "#e04f5f"}
    if palette:
        p.update(palette)
    m_feather = mat("Crane_Feather", p["feather"], roughness=0.65)
    m_wing = mat("Crane_Wing", p["wing"], roughness=0.6, emission=p["accent"], emission_strength=0.18)
    m_beak = mat("Crane_Beak", p["beak"], metallic=0.35, roughness=0.4)
    m_crest = mat("Crane_Crest", p["crest"], roughness=0.6)
    m_dark = mat("Crane_Dark", "#1f2833", roughness=0.7)
    m_glow = mat("Crane_GlowRing", p["accent"], roughness=0.4, emission=p["accent"], emission_strength=0.9, alpha=0.75)

    root = empty("CraneMountRoot", size=0.3)
    kids = []

    # Torso (first mesh uses main feather material; second uses accent/wing for monster hit-flash convention)
    body = sphere3("CraneBody", 0.5, (0, 0.78, 0), scale=(0.78, 0.66, 1.48), material=m_feather, parent=root, subdiv=2)
    kids.append(body)
    # Tail plume fanning backward (-Z)
    for i, ang in enumerate((-22, 0, 22)):
        t = box3(f"TailPlume{i}", (0.16, 0.04, 0.62), (math.sin(math.radians(ang)) * 0.2, 0.88, -0.88), (12, ang, 0), m_wing, parent=root)
        kids.append(t)

    # Neck, head, beak, crest
    kids.append(segment3("CraneNeck", (0, 0.88, 0.52), (0, 1.42, 0.86), 0.13, 0.085, segments=8, material=m_feather, parent=root))
    kids.append(sphere3("CraneHead", 0.14, (0, 1.46, 0.92), scale=(0.85, 0.88, 1.2), material=m_feather, parent=root, subdiv=2))
    kids.append(cone3("CraneBeak", 0.055, 0.36, segments=6, pos=(0, 1.43, 1.20), material=m_beak, parent=root, axis="z"))
    kids.append(cone3("CrownCrest", 0.045, 0.16, segments=5, pos=(0, 1.60, 0.88), rot=(-25, 0, 0), material=m_crest, parent=root))
    for sx, sname in ((-1, "L"), (1, "R")):
        kids.append(sphere3(f"CraneEye{sname}", 0.026, (sx * 0.095, 1.49, 0.98), material=m_dark, parent=root, subdiv=1))

    # Legs tucked slightly back for flight-ready crane silhouette
    for sx, sname in ((-1, "L"), (1, "R")):
        kids.append(segment3(f"LegUpper{sname}", (sx * 0.16, 0.52, 0.05), (sx * 0.18, 0.24, -0.12), 0.045, 0.035, segments=6, material=m_dark, parent=root))
        kids.append(segment3(f"LegLower{sname}", (sx * 0.18, 0.24, -0.12), (sx * 0.18, 0.16, -0.52), 0.032, 0.022, segments=6, material=m_dark, parent=root))
        kids.append(box3(f"Foot{sname}", (0.10, 0.03, 0.18), (sx * 0.18, 0.15, -0.56), material=m_beak, parent=root))

    # Flapping wings (hinge pivots with identity rest rotation; geometry extends along local +-X)
    def make_wing(side, hinge):
        sx = -1 if side == "left" else 1

        def build_fn(pivot):
            box3(f"WingInner_{side}", (0.72, 0.06, 0.68), (sx * 0.36, 0, -0.04), (0, 0, sx * -4), m_wing, parent=pivot)
            box3(f"WingOuter_{side}", (0.62, 0.045, 0.52), (sx * 0.98, -0.02, -0.12), (0, sx * -12, sx * -6), m_feather, parent=pivot)
            for k in range(4):
                box3(f"PrimaryFeather_{side}_{k}", (0.36, 0.03, 0.11),
                     (sx * (1.26 - k * 0.03), -0.03, 0.06 - k * 0.14),
                     (0, sx * (14 + k * 7), sx * -8), m_wing, parent=pivot)

        return make_flapping_wing(f"wing_{side}", side, hinge, build_fn, parent=root, beast=False)

    make_wing("left", (-0.30, 1.02, 0.08))
    make_wing("right", (0.30, 1.02, 0.08))

    # Spinning cultivation aura ring beneath crane (rotates flat under spin_ring.rotation.z = t)
    ring = spin_ring("spin_ring", 1.15, 0.028, (0, 0.36, 0), m_glow)
    ring.parent = root
    ring.matrix_parent_inverse = Matrix.Identity(4)
    ring.location = from_three((0, 0.36, 0))

    # RideSeat: position.y is read by game as rideHeight (Hips lift above 0.88m standing height)
    seat = add_ride_seat(root, (0, 0.78, -0.04))

    bpy.context.view_layer.update()
    return root, seat


def build_spirit_fox(palette=None, with_wings=True):
    """Spirit fox companion facing +Z with optional sb_wing_l / sb_wing_r pivots. Place in spirit-beasts/beast_tN.glb.
    Game sets group position y = 0.18 + bob, so feet near local y=0 sit nicely above ground."""
    p = {"fur": "#f2ece1", "accent": "#5ce1e6", "inner": "#ffd1dc"}
    if palette:
        p.update(palette)
    m_fur = mat("Fox_Fur", p["fur"], roughness=0.78)
    m_glow = mat("Fox_Glow", p["accent"], roughness=0.4, emission=p["accent"], emission_strength=0.85)
    m_ear = mat("Fox_InnerEar", p["inner"], roughness=0.8)
    m_eye = mat("Fox_Eye", "#1b2230", roughness=0.5)

    root = empty("SpiritFoxRoot", size=0.2)
    # Body first (fur material), tail/glow second -> clean material order
    sphere3("FoxBody", 0.26, (0, 0.32, 0), scale=(0.92, 0.95, 1.55), material=m_fur, parent=root, subdiv=2)
    sphere3("FoxChestFluff", 0.18, (0, 0.34, 0.24), scale=(1, 1.05, 0.9), material=m_glow, parent=root, subdiv=1)
    # Tail with glowing tip
    segment3("FoxTailBase", (0, 0.34, -0.34), (0, 0.54, -0.62), 0.085, 0.11, segments=7, material=m_fur, parent=root)
    cone3("FoxTailTip", 0.10, 0.26, segments=7, pos=(0, 0.62, -0.74), rot=(-35, 0, 0), material=m_glow, parent=root)
    # Head, snout, ears, eyes
    sphere3("FoxHead", 0.19, (0, 0.56, 0.34), scale=(1.0, 0.92, 1.0), material=m_fur, parent=root, subdiv=2)
    cone3("FoxSnout", 0.075, 0.16, segments=6, pos=(0, 0.525, 0.54), axis="z", material=m_fur, parent=root)
    for sx, sname in ((-1, "L"), (1, "R")):
        cone3(f"FoxEar{sname}", 0.075, 0.24, segments=4, pos=(sx * 0.12, 0.78, 0.31), rot=(0, 0, sx * -14), material=m_fur, parent=root)
        cone3(f"FoxEarInner{sname}", 0.045, 0.16, segments=4, pos=(sx * 0.12, 0.77, 0.345), rot=(0, 0, sx * -14), material=m_ear, parent=root)
        sphere3(f"FoxEye{sname}", 0.026, (sx * 0.085, 0.59, 0.50), material=m_eye, parent=root, subdiv=1)
    # Small paws
    for sx in (-1, 1):
        for zoff in (0.20, -0.20):
            sphere3(f"FoxPaw_{sx}_{zoff}", 0.065, (sx * 0.13, 0.07, zoff), scale=(1, 1.1, 1.3), material=m_fur, parent=root, subdiv=1)

    if with_wings:
        def wing_fn(sx):
            def build_fn(pivot):
                box3("FoxWingFeatherA", (0.32, 0.03, 0.14), (sx * 0.16, 0, 0.02), (0, sx * -10, 0), m_glow, parent=pivot)
                box3("FoxWingFeatherB", (0.24, 0.03, 0.11), (sx * 0.12, -0.01, -0.10), (0, sx * 12, 0), m_glow, parent=pivot)
            return build_fn

        make_flapping_wing("sb_wing_l", "left", (-0.18, 0.48, 0.02), wing_fn(-1), parent=root, beast=True)
        make_flapping_wing("sb_wing_r", "right", (0.18, 0.48, 0.02), wing_fn(1), parent=root, beast=True)

    bpy.context.view_layer.update()
    return root


def build_wolf_monster(palette=None):
    """Low-poly demonic wolf facing +Z, ground at y=0, head below ~1.25m (HP bar at 1.75m).
    Material order: body material first, accent second so hit-flash flashes body + accent cleanly."""
    p = {"body": "#2d3138", "accent": "#e04848", "mane": "#1c1e24", "fang": "#f2efe6"}
    if palette:
        p.update(palette)
    m_body = mat("Wolf_Body", p["body"], roughness=0.82)
    m_accent = mat("Wolf_Accent", p["accent"], roughness=0.45, emission=p["accent"], emission_strength=0.55)
    m_mane = mat("Wolf_Mane", p["mane"], roughness=0.88)
    m_fang = mat("Wolf_Fang", p["fang"], roughness=0.5)

    root = empty("WolfMonsterRoot", size=0.25)
    # First mesh uses body material (hitFlashMaterials[0])
    sphere3("WolfTorso", 0.42, (0, 0.68, -0.05), scale=(0.86, 0.86, 1.65), material=m_body, parent=root, subdiv=2)
    # Second mesh uses accent material (hitFlashMaterials[1])
    sphere3("WolfChestGlow", 0.22, (0, 0.74, 0.36), scale=(1.1, 1.0, 0.8), material=m_accent, parent=root, subdiv=1)

    # Neck ruff & head facing +Z
    sphere3("WolfManeRuff", 0.34, (0, 0.86, 0.36), scale=(1.05, 1.0, 0.95), material=m_mane, parent=root, subdiv=1)
    sphere3("WolfHead", 0.26, (0, 0.96, 0.62), scale=(0.95, 0.92, 1.1), material=m_body, parent=root, subdiv=2)
    box3("WolfSnout", (0.24, 0.16, 0.30), (0, 0.90, 0.86), material=m_body, parent=root)
    for sx, sname in ((-1, "L"), (1, "R")):
        cone3(f"WolfEar{sname}", 0.085, 0.26, segments=4, pos=(sx * 0.16, 1.24, 0.56), rot=(0, 0, sx * -10), material=m_mane, parent=root)
        sphere3(f"WolfEye{sname}", 0.036, (sx * 0.11, 1.01, 0.80), material=m_accent, parent=root, subdiv=1)
        cone3(f"WolfFang{sname}", 0.024, 0.11, segments=4, pos=(sx * 0.075, 0.80, 0.96), rot=(180, 0, 0), material=m_fang, parent=root)
        # Horns / dark spikes on shoulders
        cone3(f"WolfShoulderSpike{sname}", 0.07, 0.30, segments=5, pos=(sx * 0.24, 1.05, 0.22), rot=(0, 0, sx * -28), material=m_accent, parent=root)

    # Four legs
    for sx in (-1, 1):
        for zoff in (0.34, -0.42):
            cyl3(f"WolfLeg_{sx}_{zoff}", r_bottom=0.06, r_top=0.095, height=0.56, segments=6, pos=(sx * 0.22, 0.28, zoff), material=m_body, parent=root)
            box3(f"WolfPaw_{sx}_{zoff}", (0.15, 0.09, 0.20), (sx * 0.22, 0.045, zoff + 0.03), material=m_mane, parent=root)

    # Tail curving up-back with accent tip
    segment3("WolfTailBase", (0, 0.74, -0.68), (0, 0.98, -1.04), 0.10, 0.065, segments=6, material=m_mane, parent=root)
    sphere3("WolfTailTip", 0.085, (0, 1.04, -1.12), material=m_accent, parent=root, subdiv=1)

    bpy.context.view_layer.update()
    return root


# ---------------------------------------------------------------------------
# Mount / spirit beast / monster helpers
# ---------------------------------------------------------------------------

def wrap_model_root(name, children):
    """Create an identity-transform root Empty at origin, parent children under it (keeping world transforms)."""
    root = empty(name, loc=(0, 0, 0), size=0.2)
    bpy.context.view_layer.update()
    for c in children:
        set_parent_keep_world(c, root)
    return root


def add_ride_seat(mount_root_obj, loc_three):
    """RideSeat Empty directly under mount root (which must sit at y=0 with identity transform).
    Game reads seat.position.y (in meters above mount origin) as rideHeight."""
    seat = bpy.data.objects.new("RideSeat", None)
    seat.empty_display_type = "PLAIN_AXES"
    seat.empty_display_size = 0.12
    bpy.context.collection.objects.link(seat)
    seat.parent = mount_root_obj
    seat.parent_type = "OBJECT"
    seat.matrix_parent_inverse = Matrix.Identity(4)
    seat.location = from_three(loc_three)
    seat.rotation_euler = (0, 0, 0)
    seat.scale = (1, 1, 1)
    return seat


def make_flapping_wing(name, side, hinge_pos_three, build_wing_fn, parent=None, beast=False):
    """Creates wing pivot Empty at hinge with identity rest rotation and calls build_wing_fn(pivot_empty)
    which adds mesh geometry extending outward from local origin.
    side='left' (-X) or 'right' (+X). Names: wing_left/wing_right (mount) or sb_wing_l/sb_wing_r (beast)."""
    if beast:
        obj_name = "sb_wing_l" if side == "left" else "sb_wing_r"
    else:
        obj_name = "wing_left" if side == "left" else "wing_right"
    pivot = bpy.data.objects.new(obj_name, None)
    pivot.empty_display_type = "PLAIN_AXES"
    pivot.empty_display_size = 0.1
    bpy.context.collection.objects.link(pivot)
    if parent is not None:
        pivot.parent = parent
        pivot.matrix_parent_inverse = Matrix.Identity(4)
    pivot.location = from_three(hinge_pos_three)
    pivot.rotation_euler = (0, 0, 0)
    build_wing_fn(pivot)
    _ = name
    return pivot


def spin_ring(name, major_r, minor_r, pos_three, material):
    """Horizontal ring named spin_ring that spins flat around world Y under game code `spin_ring.rotation.z = t`.
    Equivalent to halo math: local Three XZ torus with Blender rot=(-90,0,0)? Build ring in local Three XY via custom verts."""
    # Build vertices in Three local XY plane (z_three = tube offset), convert to Blender local -> XZ plane.
    major_seg, minor_seg = 24, 6
    vt = []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            rr = major_r + minor_r * math.cos(b)
            vt.append((rr * math.cos(a), rr * math.sin(a), minor_r * math.sin(b)))
    vb = _from_three_local_verts(vt)
    faces = []
    for i in range(major_seg):
        for j in range(minor_seg):
            i2, j2 = (i + 1) % major_seg, (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    obj = _finish_mesh(name, vb, faces, material, False, from_three(pos_three), (-math.pi / 2, 0, 0))
    return obj


def ground_halo(name, radius, pos_three, material):
    """Ring named `halo` lying flat on ground that spins flat under `halo.rotation.z = t`."""
    return spin_ring(name, radius, 0.022, pos_three, material)


# ---------------------------------------------------------------------------
# Stats, GLB export, preview rendering
# ---------------------------------------------------------------------------

def scene_stats(arm=None):
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and not o.name.startswith("Stage_")]
    tris = 0
    for o in meshes:
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
    bpy.context.view_layer.update()
    mins = [1e9, 1e9, 1e9]
    maxs = [-1e9, -1e9, -1e9]
    for o in meshes:
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            # convert to Three.js for reporting
            wt = to_three(w)
            for i in range(3):
                mins[i] = min(mins[i], wt[i])
                maxs[i] = max(maxs[i], wt[i])
    return {
        "objects": len([o for o in bpy.data.objects if not o.name.startswith("Stage_")]),
        "meshCount": len(meshes),
        "triangles": tris,
        "materials": len([m for m in bpy.data.materials if m.users > 0]),
        "bones": len(arm.data.bones) if arm is not None else 0,
        "nlaClips": [t.name for t in arm.animation_data.nla_tracks] if (arm is not None and arm.animation_data) else [],
        "boundsThree": {"min": [round(v, 3) for v in mins], "max": [round(v, 3) for v in maxs]},
        "sizeMetersThree": [round(maxs[i] - mins[i], 3) for i in range(3)],
    }


def export_glb(filepath, objects=None, animations=True, apply_modifiers=False):
    """Exports to GLB with Y-up and custom extras (userData). Returns info dict."""
    filepath = os.path.abspath(filepath)
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")

    if objects is None:
        chosen = [
            o for o in bpy.data.objects
            if not o.name.startswith("Stage_") and o.type in ("MESH", "ARMATURE", "EMPTY")
        ]
    else:
        chosen = []
        seen = set()
        for o in objects:
            if o is None:
                continue
            for cand in [o] + list(o.children_recursive):
                if cand.name not in seen and cand.type in ("MESH", "ARMATURE", "EMPTY"):
                    seen.add(cand.name)
                    chosen.append(cand)
        for o in list(chosen):
            p = o.parent
            while p is not None:
                if p.name not in seen and p.type in ("ARMATURE", "EMPTY", "MESH"):
                    seen.add(p.name)
                    chosen.append(p)
                p = p.parent

    bpy.ops.object.select_all(action="DESELECT")
    valid_chosen = [o for o in chosen if o.name in bpy.context.view_layer.objects]
    for o in valid_chosen:
        o.select_set(True)
    arm_objs = [o for o in valid_chosen if o.type == "ARMATURE"]
    if arm_objs:
        bpy.context.view_layer.objects.active = arm_objs[0]
    elif valid_chosen:
        bpy.context.view_layer.objects.active = valid_chosen[0]

    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    candidates = {
        "filepath": filepath,
        "export_format": "GLB",
        "use_selection": True,
        "export_yup": True,
        "export_extras": True,
        "export_apply": bool(apply_modifiers),
        "export_animations": bool(animations),
        "export_animation_mode": "NLA_TRACKS",
        "export_force_sampling": True,
        "export_optimize_animation_size": False,
        "export_frame_range": False,
        "export_cameras": False,
        "export_lights": False,
        "export_materials": "EXPORT",
        "export_normals": True,
        "export_texcoords": True,
        "export_def_bones": False,
        "export_rest_position_armature": True,
    }
    kw = {k: v for k, v in candidates.items() if k in props}
    bpy.ops.export_scene.gltf(**kw)
    size = os.path.getsize(filepath)
    bpy.ops.object.select_all(action="DESELECT")
    return {"path": filepath.replace("\\", "/"), "bytes": size, "objectsExported": len(valid_chosen)}


def render_previews(out_dir, prefix="asset", views=("front_iso", "back_iso"), resolution=(640, 640), engine="BLENDER_EEVEE", frame=None):
    """Render clean studio previews into out_dir and clean up temporary studio objects afterwards.
    Views: front_iso, back_iso, side, front, top. If frame is given, poses scene at that frame (for pose QA)."""
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    if frame is not None:
        scene.frame_set(int(frame))
        bpy.context.view_layer.update()

    old_engine = scene.render.engine
    old_rx, old_ry = scene.render.resolution_x, scene.render.resolution_y
    old_filepath = scene.render.filepath

    bpy.context.view_layer.update()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    found = False
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in bpy.data.objects:
        if o.type == "MESH" and not o.name.startswith("Stage_"):
            found = True
            oe = o.evaluated_get(depsgraph)
            for c in oe.bound_box:
                w = oe.matrix_world @ Vector(c)
                mins = Vector((min(mins.x, w.x), min(mins.y, w.y), min(mins.z, w.z)))
                maxs = Vector((max(maxs.x, w.x), max(maxs.y, w.y), max(maxs.z, w.z)))
    if not found:
        mins, maxs = Vector((-0.5, -0.5, 0)), Vector((0.5, 0.5, 1.5))
    center = (mins + maxs) * 0.5
    size = max(maxs.x - mins.x, maxs.y - mins.y, maxs.z - mins.z, 0.5)
    dist = size * 2.4

    # Camera directions in Blender world space (-Y is character front)
    dirs = {
        "front_iso": Vector((0.65, -1.0, 0.45)),
        "back_iso": Vector((-0.65, 1.0, 0.45)),
        "side": Vector((1.3, -0.25, 0.2)),
        "front": Vector((0, -1.3, 0.12)),
        "top": Vector((0.05, -0.05, 1.5)),
    }

    scene.render.engine = engine
    scene.render.resolution_x, scene.render.resolution_y = resolution
    if engine == "BLENDER_EEVEE" and hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 16

    world = scene.world or bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.18, 0.20, 0.23, 1.0)
        bg.inputs["Strength"].default_value = 0.75

    studio_objs = []
    gmat = mat("Stage_GroundMat", "#2f363e", roughness=0.95, double_sided=False)
    ground = cyl("Stage_Ground", r_bottom=size * 1.6, r_top=size * 1.6, height=0.02, segments=48, loc=(center.x, center.y, mins.z - 0.015), material=gmat)
    studio_objs.append(ground)

    for i, (off, energy, sz_l) in enumerate([
        (Vector((1.2, -1.4, 1.8)), 850, size * 1.4),
        (Vector((-1.4, -0.8, 1.0)), 420, size * 1.2),
        (Vector((0.2, 1.4, 1.6)), 600, size * 1.3),
    ]):
        ldata = bpy.data.lights.new(f"Stage_Light{i}", type="AREA")
        ldata.energy = energy * max(0.6, size * size)
        ldata.size = sz_l
        lobj = bpy.data.objects.new(f"Stage_Light{i}", ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.location = center + off * max(1.0, size * 0.8)
        direction = center - lobj.location
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        studio_objs.append(lobj)

    cdata = bpy.data.cameras.new("Stage_Cam")
    cam = bpy.data.objects.new("Stage_Cam", cdata)
    bpy.context.collection.objects.link(cam)
    cdata.lens = 50
    cdata.clip_end = 1000
    scene.camera = cam
    studio_objs.append(cam)

    saved = []
    for v in views:
        d = dirs.get(v, dirs["front_iso"])
        cam.location = center + d.normalized() * dist
        cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
        out = os.path.join(out_dir, f"{prefix}_{v}.png")
        scene.render.filepath = out
        scene.render.image_settings.file_format = "PNG"
        bpy.ops.render.render(write_still=True)
        saved.append(out.replace("\\", "/"))

    for o in studio_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    scene.render.engine = old_engine
    scene.render.resolution_x, scene.render.resolution_y = old_rx, old_ry
    scene.render.filepath = old_filepath
    scene.camera = None
    if frame is not None:
        scene.frame_set(1)
    bpy.context.view_layer.update()
    return saved


def finish(filepath, objects=None, arm=None, animations=False, preview_dir=None, prefix="asset", previews=("front_iso", "back_iso"), extra=None):
    """One-call export + stats + optional previews. Prints ASSET_KIT_RESULT=<json> marker line."""
    stats = scene_stats(arm)
    exp = export_glb(filepath, objects=objects, animations=animations)
    result = {"export": exp, "stats": stats}
    if preview_dir:
        result["previews"] = render_previews(preview_dir, prefix=prefix, views=previews)
    if extra:
        result.update(extra)
    print("ASSET_KIT_RESULT=" + json.dumps(result, ensure_ascii=False))
    return result
