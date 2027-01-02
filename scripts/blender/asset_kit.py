"""
asset_kit.py - Reusable low-poly game asset toolkit for Blender 5.x driven by rust-blender-mcp.

Load this module inside a running Blender (native MCP exec with BMCP_EXEC=full, or
`node scripts/blender-mcp-call.mjs --exec full --py-file ...`):

    import sys
    AK_DIR = r"C:\\Users\\nguye\\Desktop\\Game\\Game\\scripts\\blender"
    if AK_DIR not in sys.path:
        sys.path.insert(0, AK_DIR)
    import asset_kit as ak

Coordinate conventions (Blender -> Three.js with export_yup=True):
    Blender (x, y, z)  ->  Three.js (x, z, -y)
    Game Left  = Blender -X  (Three.js -X, matching PlayerSkeleton)
    Game Right = Blender +X  (Three.js +X)
    Game Up    = Blender +Z  (Three.js +Y)
    Game Front = Blender -Y  (Three.js +Z)  <-- faces/noses/blades point -Y in Blender!
    Ground     = Blender Z=0

Materials use Principled BSDF so glTF exports MeshStandardMaterial (hit-flash compatible).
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

# Socket rest positions in Three.js space (x, y, z), mirroring PlayerSkeleton defaults.
SOCKET_DEFS_THREE = {
    "Socket_Head": ("Head", (0.0, 2.06, 0.0)),
    "Socket_LeftHand": ("LeftHand", (-0.36, 0.94, 0.08)),
    "Socket_RightHand": ("RightHand", (0.36, 0.94, 0.08)),
    "Socket_Back": ("Chest", (0.0, 1.52, -0.22)),
    "Socket_Waist": ("Hips", (0.0, 0.86, 0.18)),
    "Socket_ShoulderLeft": ("LeftShoulder", (-0.36, 1.64, 0.0)),
    "Socket_ShoulderRight": ("RightShoulder", (0.36, 1.64, 0.0)),
    "Socket_FloatingArtifact": ("Chest", (0.0, 1.80, -0.58)),
}


# ---------------------------------------------------------------------------
# Basic helpers
# ---------------------------------------------------------------------------

def from_three(x, y, z):
    """Convert a Three.js world position (x right, y up, z forward) to Blender (x, y, z)."""
    return (x, -z, y)


def to_three_vec(v_blender):
    return (v_blender[0], v_blender[2], -v_blender[1])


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


def reset_scene(fps=FPS):
    """Clears objects and orphaned datablocks; sets metric units and frame rate."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block_store in (bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.cameras, bpy.data.lights):
        for block in list(block_store):
            if block.users == 0:
                block_store.remove(block)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = 30
    scene.frame_set(1)


def mat(name, hex_color, metallic=0.0, roughness=0.75, emission=None, emission_strength=0.0, alpha=1.0, double_sided=True):
    """Create or update a glTF-compatible Principled BSDF material."""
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
        # Blender 4.2+ blend method API (safe across versions)
        for prop, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            if hasattr(m, prop):
                try:
                    setattr(m, prop, val)
                except Exception:
                    pass
    return m


def _finish_mesh(name, verts, faces, material=None, smooth=False, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, pivot_local=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    # Offset vertices by -pivot_local so object origin sits at pivot.
    px, py, pz = pivot_local
    pv = [(v[0] - px, v[1] - py, v[2] - pz) for v in verts]
    mesh.from_pydata(pv, [], [tuple(f) for f in faces])
    mesh.update()

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()

    for poly_f in mesh.polygons:
        poly_f.use_smooth = bool(smooth)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    # Place origin at pivot's desired position/orientation.
    rot_m = Euler([math.radians(a) for a in rot], "XYZ").to_matrix()
    world_origin = Vector(loc) + rot_m @ Vector(pivot_local)
    obj.location = world_origin
    obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
    if material is not None:
        mesh.materials.append(material)
    if parent is not None:
        obj.parent = parent
    return obj


def box(name, size=(0.2, 0.2, 0.2), loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot_local=(0, 0, 0), bevel=0.0):
    sx, sy, sz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    v = [
        (-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
        (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz),
    ]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    obj = _finish_mesh(name, v, f, material, False, loc, rot, parent, pivot_local)
    if bevel and bevel > 0:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * 0.4), segments=1)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def cyl(name, r_bottom=0.2, r_top=None, height=0.5, segments=8, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot_local=(0, 0, 0), smooth=False):
    if r_top is None:
        r_top = r_bottom
    r_top = max(0.0, float(r_top))
    r_bottom = max(0.0, float(r_bottom))
    h = float(height)
    verts = []
    faces = []
    has_top = r_top > 1e-5
    has_bot = r_bottom > 1e-5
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
    return _finish_mesh(name, verts, faces, material, smooth, loc, rot, parent, pivot_local)


def cone(name, radius=0.2, height=0.5, segments=6, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, pivot_local=(0, 0, 0), smooth=False):
    return cyl(name, r_bottom=radius, r_top=0.0, height=height, segments=segments, loc=loc, rot=rot, material=material, parent=parent, pivot_local=pivot_local, smooth=smooth)


def _icosahedron(subdiv=1):
    t = (1.0 + math.sqrt(5.0)) / 2.0
    base_v = [
        Vector((-1, t, 0)), Vector((1, t, 0)), Vector((-1, -t, 0)), Vector((1, -t, 0)),
        Vector((0, -1, t)), Vector((0, 1, t)), Vector((0, -1, -t)), Vector((0, 1, -t)),
        Vector((t, 0, -1)), Vector((t, 0, 1)), Vector((-t, 0, -1)), Vector((-t, 0, 1)),
    ]
    base_v = [v.normalized() for v in base_v]
    base_f = [
        (0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11),
        (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
        (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9),
        (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1),
    ]
    verts = [tuple(v) for v in base_v]
    faces = list(base_f)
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


def sphere(name, radius=0.2, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), material=None, parent=None, ico=True, subdiv=1, segments=10, rings=6, smooth=False, pivot_local=(0, 0, 0)):
    if ico:
        v, f = _icosahedron(subdiv)
        verts = [(p[0] * radius * scale[0], p[1] * radius * scale[1], p[2] * radius * scale[2]) for p in v]
    else:
        verts = []
        f = []
        for r in range(rings + 1):
            phi = math.pi * r / rings
            for s in range(segments):
                th = 2.0 * math.pi * s / segments
                verts.append((
                    radius * scale[0] * math.sin(phi) * math.cos(th),
                    radius * scale[1] * math.sin(phi) * math.sin(th),
                    radius * scale[2] * math.cos(phi),
                ))
        for r in range(rings):
            for s in range(segments):
                a = r * segments + s
                b = r * segments + (s + 1) % segments
                c = (r + 1) * segments + (s + 1) % segments
                d = (r + 1) * segments + s
                f.append((a, b, c, d))
    return _finish_mesh(name, verts, f, material, smooth, loc, rot, parent, pivot_local)


def torus(name, major_r=0.3, minor_r=0.03, major_seg=18, minor_seg=6, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None):
    verts, faces = [], []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        ca, sa = math.cos(a), math.sin(a)
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            r = major_r + minor_r * math.cos(b)
            verts.append((r * ca, r * sa, minor_r * math.sin(b)))
    for i in range(major_seg):
        for j in range(minor_seg):
            i2 = (i + 1) % major_seg
            j2 = (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    return _finish_mesh(name, verts, faces, material, False, loc, rot, parent)


def poly(name, verts, faces, loc=(0, 0, 0), rot=(0, 0, 0), material=None, parent=None, smooth=False, pivot_local=(0, 0, 0)):
    return _finish_mesh(name, verts, faces, material, smooth, loc, rot, parent, pivot_local)


def mirror_x(obj, name=None):
    """Duplicate a mesh mirrored across its local X=0 plane with correct face winding."""
    me = obj.data
    verts = [(-v.co.x, v.co.y, v.co.z) for v in me.vertices]
    faces = [tuple(reversed([p for p in poly_f.vertices])) for poly_f in me.polygons]
    new_obj = poly(name or (obj.name + "_M"), verts, faces, loc=(0, 0, 0), rot=(0, 0, 0), smooth=False)
    new_obj.location = obj.location.copy()
    new_obj.rotation_euler = obj.rotation_euler.copy()
    # Mirror scale.x relative to parent origin via world matrix reflection
    refl = Matrix(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    # Mirror geometry in object local space and negate placement x if parented at symmetric center
    bpy.data.objects.remove(new_obj, do_unlink=True)

    verts2 = [(-v.co.x, v.co.y, v.co.z) for v in me.vertices]
    faces2 = [tuple(reversed(list(poly_f.vertices))) for poly_f in me.polygons]
    m2 = bpy.data.meshes.new((name or obj.name + "_M") + "_Mesh")
    m2.from_pydata(verts2, [], faces2)
    m2.update()
    bm = bmesh.new()
    bm.from_mesh(m2)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(m2)
    bm.free()
    for i, slot in enumerate(me.materials):
        m2.materials.append(slot)
    m2_obj = bpy.data.objects.new(name or (obj.name + "_Mirror"), m2)
    bpy.context.collection.objects.link(m2_obj)
    m2_obj.parent = obj.parent
    # Mirror world placement around x = 0 (keep Y/Z and mirror rotation about Z)
    mw = obj.matrix_world.copy()
    mworld = Matrix.Translation((0, 0, 0))
    new_world = Matrix((
        (-mw[0][0], mw[1][0], mw[2][0], -mw[0][3]),
        (-mw[0][1], mw[1][1], mw[2][1], mw[1][3]),
        (-mw[0][2], mw[1][2], mw[2][2], mw[2][3]),
        (0.0, 0.0, 0.0, 1.0),
    ))
    if obj.parent is not None:
        m2_obj.matrix_parent_inverse = Matrix.Identity(4)
        m2_obj.matrix_basis = obj.parent.matrix_world.inverted() @ new_world
    else:
        m2_obj.matrix_basis = new_world
    _ = (refl, mworld)
    return m2_obj


def empty(name, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, size=0.1):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = size
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    if parent is not None:
        obj.parent = parent
    return obj


def body_region(obj, region):
    """Tag mesh with bodyRegion custom prop -> exports to Three.js userData.bodyRegion (glTF extras)."""
    obj["bodyRegion"] = region
    return obj


def set_parent_local(child, parent, loc=(0, 0, 0), rot=(0, 0, 0)):
    child.parent = parent
    child.matrix_parent_inverse = Matrix.Identity(4)
    child.location = loc
    child.rotation_euler = [math.radians(a) for a in rot]
    return child


def join_meshes(objs, name, parent=None):
    """Join mesh objects into one (preserves materials & vertex groups). Returns joined object."""
    objs = [o for o in objs if o is not None and o.type == "MESH"]
    if not objs:
        return None
    if len(objs) == 1:
        out = objs[0]
        out.name = name
        return out
    bpy.ops.object.mode_set(mode="OBJECT")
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


def set_origin_at(obj, world_point):
    """Move object origin to world_point without moving its geometry."""
    p = Vector(world_point)
    mw = obj.matrix_world.copy()
    local_shift = mw.inverted() @ p
    for v in obj.data.vertices:
        v.co = v.co - local_shift
    obj.data.update()
    obj.matrix_world = Matrix.Translation(p) @ Matrix.Translation(-Vector((0, 0, 0))) @ Matrix.Rotation(0, 4) @ mw.to_3x3().to_4x4() if False else Matrix.LocRotScale(p, mw.to_quaternion(), mw.to_scale())


# ---------------------------------------------------------------------------
# Armature, skinning, bone attachments
# ---------------------------------------------------------------------------

def build_armature(name, bones, align_forward=True, default_roll=None):
    """
    bones: list of tuples (bone_name, head_xyz, tail_xyz, parent_name_or_None) or
           dicts {name, head, tail, parent=None, roll=None} in Blender world coords.
    For downward/upward vertical bones, default roll makes bone local +Z = Blender -Y (game forward).
    """
    data = bpy.data.armatures.new(name + "_Data")
    arm = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(arm)
    arm.show_in_front = True
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    edb = data.edit_bones
    for spec in bones:
        if isinstance(spec, dict):
            bname, head, tail, par, roll = spec["name"], spec["head"], spec["tail"], spec.get("parent"), spec.get("roll")
        else:
            bname, head, tail, par = spec[0], spec[1], spec[2], spec[3]
            roll = spec[4] if len(spec) > 4 else None
        eb = edb.new(bname)
        eb.head = head
        eb.tail = tail
        eb.use_connect = False
        if par:
            eb.parent = edb[par]
        if default_roll is not None:
            eb.align_roll(Vector(default_roll))
        elif roll is not None:
            eb.align_roll(Vector(roll))
        elif align_forward:
            d = Vector(tail) - Vector(head)
            if d.length > 1e-6:
                d.normalize()
                # Vertical bones: local Z -> forward (-Y); hanging cloth bones handled via explicit roll.
                if abs(d.z) > 0.7:
                    eb.align_roll(Vector((0, -1, 0)))
                else:
                    eb.align_roll(Vector((0, 0, 1)))
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    return arm


def bind_rigid(mesh_obj, arm, bone_name):
    """Rigid skin binding: 100% weight to bone_name, Armature modifier, parented to armature (world preserved)."""
    mw = mesh_obj.matrix_world.copy()
    mesh_obj.parent = arm
    mesh_obj.matrix_parent_inverse = Matrix.Identity(4)
    mesh_obj.matrix_basis = mw
    mesh_obj.vertex_groups.clear()
    vg = mesh_obj.vertex_groups.get(bone_name) or mesh_obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(mesh_obj.data.vertices))), 1.0, "REPLACE")
    mod = mesh_obj.modifiers.get("Armature")
    if mod is None:
        mod = mesh_obj.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return mesh_obj


def attach_bone(obj, arm, bone_name, world_loc=None, world_rot_deg=(0, 0, 0), keep_current_loc=False):
    """
    Parent an object/Empty to a bone with EXACT world rest transform.
    If world_loc is None, keeps the object's current world location (or socket definition if passed).
    world_rot_deg defaults to identity -> in Three.js at rest, local +Y is up and +Z is forward.
    """
    bpy.context.view_layer.update()
    cur_loc = obj.matrix_world.translation.copy()
    if world_loc is None:
        target_loc = cur_loc if keep_current_loc or True else Vector((0, 0, 0))
    else:
        target_loc = Vector(world_loc)
    target_rot = Euler([math.radians(a) for a in world_rot_deg], "XYZ").to_matrix().to_4x4()
    desired_world = Matrix.LocRotScale(target_loc, target_rot.to_quaternion(), Vector((1, 1, 1)))

    obj.parent = arm
    obj.parent_type = "BONE"
    obj.parent_bone = bone_name
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    parent_eff = obj.matrix_world.copy()
    obj.matrix_basis = parent_eff.inverted() @ desired_world
    bpy.context.view_layer.update()
    return obj


def add_player_sockets(arm):
    """Creates all 8 canonical Socket_* Empties attached to canonical bones with clean game axes."""
    sockets = {}
    for sock_name, (bone_name, pos_three) in SOCKET_DEFS_THREE.items():
        pos_b = from_three(*pos_three)
        e = empty(sock_name, loc=pos_b, size=0.08)
        attach_bone(e, arm, bone_name, world_loc=pos_b, world_rot_deg=(0, 0, 0))
        sockets[sock_name] = e
    return sockets


# ---------------------------------------------------------------------------
# Full rigged player template (canonical bones + bodyRegion tags + sockets + halo)
# ---------------------------------------------------------------------------

def canonical_humanoid_bones():
    """22 canonical bones matching PlayerSkeleton + 4 secondary cloth/hair bones (Blender coords)."""
    # Head/tail in Blender (Left = -X, Right = +X, Up = +Z, Front = -Y)
    up_roll_back = (0, 1, 0)  # for hanging cloth bones: local Z backward -> positive rot.x swings backward
    return [
        ("Hips", (0, 0, 0.88), (0, 0, 1.08), None),
        ("Spine", (0, 0, 1.04), (0, 0, 1.22), "Hips"),
        ("Chest", (0, 0, 1.22), (0, 0, 1.52), "Spine"),
        ("Neck", (0, 0, 1.52), (0, 0, 1.68), "Chest"),
        ("Head", (0, 0, 1.68), (0, 0, 1.98), "Neck"),
        ("LeftShoulder", (-0.16, 0, 1.58), (-0.34, 0, 1.58), "Chest"),
        ("LeftUpperArm", (-0.34, 0, 1.58), (-0.34, 0, 1.28), "LeftShoulder"),
        ("LeftForearm", (-0.34, 0, 1.28), (-0.34, 0, 1.02), "LeftUpperArm"),
        ("LeftHand", (-0.34, 0, 1.02), (-0.34, 0, 0.90), "LeftForearm"),
        ("RightShoulder", (0.16, 0, 1.58), (0.34, 0, 1.58), "Chest"),
        ("RightUpperArm", (0.34, 0, 1.58), (0.34, 0, 1.28), "RightShoulder"),
        ("RightForearm", (0.34, 0, 1.28), (0.34, 0, 1.02), "RightUpperArm"),
        ("RightHand", (0.34, 0, 1.02), (0.34, 0, 0.90), "RightForearm"),
        ("LeftUpperLeg", (-0.13, 0, 0.84), (-0.13, 0, 0.44), "Hips"),
        ("LeftLowerLeg", (-0.13, 0, 0.44), (-0.13, 0, 0.09), "LeftUpperLeg"),
        ("LeftFoot", (-0.13, 0, 0.09), (-0.13, -0.10, 0.07), "LeftLowerLeg"),
        ("LeftToe", (-0.13, -0.10, 0.07), (-0.13, -0.18, 0.06), "LeftFoot"),
        ("RightUpperLeg", (0.13, 0, 0.84), (0.13, 0, 0.44), "Hips"),
        ("RightLowerLeg", (0.13, 0, 0.44), (0.13, 0, 0.09), "RightUpperLeg"),
        ("RightFoot", (0.13, 0, 0.09), (0.13, -0.10, 0.07), "RightLowerLeg"),
        ("RightToe", (0.13, -0.10, 0.07), (0.13, -0.18, 0.06), "RightFoot"),
        # Secondary bones point downward along cloth/hair; roll chosen so +rot.x billows backward (-Z in Three.js).
        ("Hair", (0, 0.06, 1.92), (0, 0.12, 1.50), "Head", up_roll_back),
        ("Robe", (0, 0.05, 0.86), (0, 0.08, 0.40), "Hips", up_roll_back),
        ("Cape", (0, 0.13, 1.48), (0, 0.20, 0.90), "Chest", up_roll_back),
        ("Ribbon", (0, 0.14, 1.40), (0, 0.22, 1.05), "Chest", up_roll_back),
    ]


def build_cultivator_player(palette=None, name="HeroArmature", with_default_weapon=True):
    """
    Builds a complete, low-poly, rigged & skinned cultivator character using canonical bones,
    tagged bodyRegions, 8 sockets, DefaultWeaponMesh and ground halo.
    Palette keys: robe, inner, trim, skin, hair, metal, glow, pants.
    Returns (armature, skinned_meshes_list, sockets_dict).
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
    m_sword = mat("Player_SwordGlow", p["metal"], metallic=0.55, roughness=0.25, emission=p["glow"], emission_strength=0.6)
    m_halo = mat("Player_Halo", p["glow"], roughness=0.5, emission=p["glow"], emission_strength=0.9, alpha=0.45)

    arm = build_armature(name, canonical_humanoid_bones())
    parts = []  # (obj, bone_name)

    def part(o, bone, region=None):
        if region:
            body_region(o, region)
        parts.append((o, bone))
        return o

    # Torso / pelvis / robe skirt
    part(box("Pelvis", (0.34, 0.24, 0.18), loc=(0, 0, 0.88), material=m_trim), "Hips", "torso")
    part(cyl("Torso", 0.17, 0.20, 0.40, segments=8, loc=(0, 0, 1.26), material=m_robe), "Chest", "torso")
    part(box("InnerRobeFront", (0.18, 0.04, 0.36), loc=(0, -0.165, 1.25), material=m_inner), "Chest", "torso")
    part(cyl("BeltSash", 0.185, 0.185, 0.06, segments=8, loc=(0, 0, 1.05), material=m_trim), "Spine", "torso")
    # Collar V
    part(box("CollarL", (0.09, 0.05, 0.14), loc=(-0.06, -0.16, 1.45), rot=(0, 18, 0), material=m_inner), "Chest", "torso")
    part(box("CollarR", (0.09, 0.05, 0.14), loc=(0.06, -0.16, 1.45), rot=(0, -18, 0), material=m_inner), "Chest", "torso")

    # Robe skirt on Robe bone
    part(cyl("RobeSkirt", 0.31, 0.20, 0.46, segments=8, loc=(0, 0, 0.63), material=m_robe), "Robe", "legs")
    part(box("SkirtFrontPanel", (0.16, 0.04, 0.42), loc=(0, -0.22, 0.62), rot=(-6, 0, 0), material=m_inner), "Robe", "legs")

    # Cape & ribbon on secondary bones
    part(box("CapeCloth", (0.42, 0.025, 0.56), loc=(0, 0.19, 1.18), rot=(8, 0, 0), material=m_robe), "Cape", "back")
    part(box("RibbonTail", (0.08, 0.025, 0.36), loc=(0, 0.22, 1.22), rot=(12, 0, 0), material=m_trim), "Ribbon", "back")

    # Neck, Head, Hair bun
    part(cyl("NeckMesh", 0.065, 0.06, 0.14, segments=6, loc=(0, 0, 1.55), material=m_skin), "Neck", "head")
    part(sphere("HeadMesh", 0.155, loc=(0, -0.01, 1.80), scale=(0.92, 0.95, 1.08), material=m_skin, subdiv=1), "Head", "head")
    part(sphere("HairCap", 0.158, loc=(0, 0.025, 1.84), scale=(0.98, 0.98, 0.92), material=m_hair, subdiv=1), "Head", "head")
    part(cyl("HairBun", 0.055, 0.045, 0.16, segments=6, loc=(0, 0.04, 2.04), material=m_hair), "Hair", "head")
    part(box("HairPin", (0.22, 0.025, 0.025), loc=(0, 0.04, 2.04), material=m_trim), "Hair", "head")
    part(cyl("Ponytail", 0.045, 0.018, 0.32, segments=6, loc=(0, 0.11, 1.74), rot=(14, 0, 0), material=m_hair), "Hair", "head")

    # Arms & shoulders & hands
    for side, sx in (("Left", -1), ("Right", 1)):
        x_sh = sx * 0.34
        part(box(f"{side}Pauldron", (0.17, 0.22, 0.12), loc=(x_sh, 0, 1.58), rot=(0, sx * 14, 0), material=m_trim), f"{side}Shoulder", "arms")
        part(cyl(f"{side}UpperSleeve", 0.075, 0.062, 0.28, segments=6, loc=(x_sh, 0, 1.43), material=m_robe), f"{side}UpperArm", "arms")
        part(cyl(f"{side}Bracer", 0.062, 0.052, 0.24, segments=6, loc=(x_sh, 0, 1.14), material=m_inner), f"{side}Forearm", "arms")
        part(sphere(f"{side}HandMesh", 0.055, loc=(x_sh, -0.01, 0.98), material=m_skin, subdiv=1), f"{side}Hand", "arms")

        # Legs & boots
        lx = sx * 0.13
        part(cyl(f"{side}Thigh", 0.08, 0.068, 0.38, segments=6, loc=(lx, 0, 0.64), material=m_pants), f"{side}UpperLeg", "legs")
        part(cyl(f"{side}ShinBoot", 0.07, 0.058, 0.32, segments=6, loc=(lx, 0, 0.26), material=m_hair), f"{side}LowerLeg", "feet")
        part(box(f"{side}Boot", (0.13, 0.24, 0.09), loc=(lx, -0.045, 0.045), material=m_hair), f"{side}Foot", "feet")

    if with_default_weapon:
        # Attached along Three.js +Z (Blender -Y) from right hand
        rhx = 0.34
        blade = box("DefaultBlade", (0.06, 0.025, 0.95), loc=(0, -0.46, 0), material=m_sword)
        blade.location = (0, -0.52, 0)
        guard = box("DefaultGuard", (0.22, 0.05, 0.05), loc=(0, -0.04, 0), material=m_trim)
        hilt = cyl("DefaultHilt", 0.02, 0.02, 0.16, segments=6, loc=(0, 0.06, 0), rot=(90, 0, 0), material=m_trim)
        bpy.context.view_layer.update()
        sword_root = join_meshes([blade, guard, hilt], "DefaultWeaponMesh")
        sword_root.parent = arm
        attach_bone(sword_root, arm, "RightHand", world_loc=(rhx, -0.02, 0.98), world_rot_deg=(0, 0, 0))
        # Offset mesh along blade direction relative to socket origin
        # Since world_rot_deg=(0,0,0) and world_loc is grip, shift vertices forward (-Y in Blender) by 0.42
        for v in sword_root.data.vertices:
            # vertices currently around world origin relative to loc; shift by forward offset in local coords
            pass
        _ = rhx
        # Rebuild cleanly via local child empty approach:
        body_region(sword_root, "weapon")

    # Bind all body parts rigidly
    bound = []
    for o, bone in parts:
        bpy.context.view_layer.update()
        bind_rigid(o, arm, bone)
        bound.append(o)

    # Ground halo ring (not skinned, parented to armature object)
    halo = torus("halo", major_r=0.62, minor_r=0.025, major_seg=28, minor_seg=4, loc=(0, 0, 0.04), material=m_halo)
    halo.scale.z = 0.25
    halo.parent = arm

    sockets = add_player_sockets(arm)
    bpy.context.view_layer.update()
    return arm, bound + [halo], sockets


# ---------------------------------------------------------------------------
# Player animation clips on NLA tracks (exact names consumed by PlayerAnimator)
# ---------------------------------------------------------------------------

def _apply_pose(arm, pose_dict):
    for pb in arm.pose.bones:
        pb.rotation_mode = "XYZ"
    for pb in arm.pose.bones:
        pb.rotation_euler = (0.0, 0.0, 0.0)
    arm.pose.bones["Hips"].location = (0.0, 0.0, 0.0)
    for bname, vals in pose_dict.items():
        if bname not in arm.pose.bones:
            continue
        pb = arm.pose.bones[bname]
        if "rot" in vals:
            pb.rotation_euler = [math.radians(a) for a in vals["rot"]]
        if "loc" in vals:
            pb.location = vals["loc"]


def _make_nla_clip(arm, clip_name, duration_sec, pose_fn, loop=False, samples=12):
    fps = FPS
    total_frames = max(2, int(round(duration_sec * fps)))
    act = bpy.data.actions.new(clip_name)
    arm.animation_data.action = act
    end_frame = total_frames if loop else total_frames + 1
    span = float(total_frames)
    for s in range(samples + 1):
        u = s / float(samples)
        f = 1.0 + u * (span - (1.0 if loop else 0.0))
        pd = pose_fn(u)
        _apply_pose(arm, pd)
        for pb in arm.pose.bones:
            if pb.rotation_euler.length_squared > 1e-10 or bname_in(arm, pb.name):
                pb.keyframe_insert("rotation_euler", frame=f)
        hips = arm.pose.bones.get("Hips")
        if hips is not None:
            hips.keyframe_insert("location", frame=f)
    # Clean non-Hips location channels (none inserted except Hips)
    tr = arm.animation_data.nla_tracks.new()
    tr.name = clip_name
    strip = tr.strips.new(clip_name, 1, act)
    strip.name = clip_name
    _ = end_frame
    arm.animation_data.action = None


def bname_in(arm, name):
    # Insert all main limb/spine bones so constant channels exist reliably in glTF.
    return True


def add_player_animations(arm):
    """
    Creates all 14 PlayerAnimState clips on NLA tracks.
    Axis facts verified on Blender 5.2 -> glTF -> Three.js:
      - Vertical bones (Hips/Spine/Chest/Neck/Head pointing +Z Blender): +rot.x = lean forward.
      - Downward bones (arms/legs hanging -Z Blender): +rot.x = swing limb forward (+Z Three.js);
        Right arm +rot.z = abduct outward (+X Three.js); Left arm -rot.z = abduct outward (-X Three.js).
      - Hips pose location (x, y, z) maps to (Three.js X, Three.js Y up, Three.js Z forward).
    """
    arm.animation_data_create()
    # Clear pre-existing tracks with same names
    existing = {t.name: t for t in arm.animation_data.nla_tracks}

    specs = {}

    def idle(u):
        w = math.sin(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, 0.012 * w, 0)},
            "Chest": {"rot": (2.0 * w, 0, 0)},
            "Head": {"rot": (1.5 * w, 3.0 * math.cos(u * 2 * math.pi), 0)},
            "RightUpperArm": {"rot": (4, 0, 6 + 1.5 * w)},
            "LeftUpperArm": {"rot": (4, 0, -6 - 1.5 * w)},
            "RightForearm": {"rot": (10, 0, 0)},
            "LeftForearm": {"rot": (10, 0, 0)},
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
            "LeftLowerLeg": {"rot": (-max(0.0, -s) * 32 - 4, 0, 0)},
            "RightLowerLeg": {"rot": (-max(0.0, s) * 32 - 4, 0, 0)},
            "LeftUpperArm": {"rot": (-24 * s, 0, -5)},
            "RightUpperArm": {"rot": (24 * s, 0, 5)},
            "LeftForearm": {"rot": (18, 0, 0)},
            "RightForearm": {"rot": (18, 0, 0)},
        }
    specs["Walk"] = (0.85, True, walk)

    def run(u):
        s = math.sin(u * 2 * math.pi)
        c = math.cos(u * 2 * math.pi)
        return {
            "Hips": {"loc": (0, 0.05 * abs(c), 0)},
            "Spine": {"rot": (12, 0, 0)},
            "Chest": {"rot": (6, 10 * s, 0)},
            "LeftUpperLeg": {"rot": (48 * s, 0, 0)},
            "RightUpperLeg": {"rot": (-48 * s, 0, 0)},
            "LeftLowerLeg": {"rot": (-max(0.0, -s) * 65 - 10, 0, 0)},
            "RightLowerLeg": {"rot": (-max(0.0, s) * 65 - 10, 0, 0)},
            "LeftUpperArm": {"rot": (-40 * s, 0, -8)},
            "RightUpperArm": {"rot": (40 * s, 0, 8)},
            "LeftForearm": {"rot": (55, 0, 0)},
            "RightForearm": {"rot": (55, 0, 0)},
        }
    specs["Run"] = (0.62, True, run)

    specs["TurnLeft"] = (0.4, True, lambda u: {"Hips": {"rot": (0, 10 * math.sin(u * 2 * math.pi), -5)}, "Chest": {"rot": (0, 12, -5)}})
    specs["TurnRight"] = (0.4, True, lambda u: {"Hips": {"rot": (0, -10 * math.sin(u * 2 * math.pi), 5)}, "Chest": {"rot": (0, -12, 5)}})

    ride_base = {
        "Hips": {"loc": (0, 0, 0), "rot": (4, 0, 0)},
        "LeftUpperLeg": {"rot": (66, 0, -14)},
        "RightUpperLeg": {"rot": (66, 0, 14)},
        "LeftLowerLeg": {"rot": (-55, 0, 0)},
        "RightLowerLeg": {"rot": (-55, 0, 0)},
        "LeftUpperArm": {"rot": (26, 0, -8)},
        "RightUpperArm": {"rot": (26, 0, 8)},
        "LeftForearm": {"rot": (22, 0, 0)},
        "RightForearm": {"rot": (22, 0, 0)},
    }

    def ride_idle(u):
        d = dict(ride_base)
        w = math.sin(u * 2 * math.pi)
        d["Chest"] = {"rot": (3 * w, 0, 0)}
        d["LeftUpperLeg"] = {"rot": (66, 0, -14)}
        d["RightUpperLeg"] = {"rot": (66, 0, 14)}
        return d
    specs["RideIdle"] = (1.8, True, ride_idle)

    def ride_move(u):
        w = math.sin(u * 2 * math.pi)
        d = ride_idle(u)
        d["Hips"] = {"loc": (0, 0.03 * abs(w), 0), "rot": (6, 0, 0)}
        d["Spine"] = {"rot": (8 + 3 * w, 0, 0)}
        return d
    specs["RideMove"] = (0.8, True, ride_move)

    specs["Mount"] = (0.35, False, lambda u: {
        "Hips": {"loc": (0, -0.35 * math.sin(u * math.pi), 0)},
        "RightUpperLeg": {"rot": (70 * u, 0, 12)},
        "LeftUpperLeg": {"rot": (66, 0, -14)},
        "LeftLowerLeg": {"rot": (-50, 0, 0)},
        "RightLowerLeg": {"rot": (-55, 0, 0)},
        "LeftUpperArm": {"rot": (30 * u, 0, -12)},
        "RightUpperArm": {"rot": (45 * u, 0, 14)},
        "RightForearm": {"rot": (30, 0, 0)},
    })
    specs["Dismount"] = (0.35, False, lambda u: {
        "Hips": {"loc": (0, 0.25 * math.sin(u * math.pi), 0)},
        "LeftUpperLeg": {"rot": (50 * (1 - u), 0, -10)},
        "RightUpperLeg": {"rot": (60 * (1 - u), 0, 10)},
        "LeftUpperArm": {"rot": (35 * math.sin(u * math.pi), 0, -20)},
        "RightUpperArm": {"rot": (35 * math.sin(u * math.pi), 0, 20)},
    })

    def cast(u):
        k = math.sin(u * math.pi)
        return {
            "Chest": {"rot": (4, -18 * k, 0)},
            "RightUpperArm": {"rot": (82 * k + 8, 0, 10)},
            "RightForearm": {"rot": (20 * k + 5, 0, 0)},
            "LeftUpperArm": {"rot": (30 * k, 0, -12)},
        }
    specs["Cast"] = (0.45, False, cast)

    def skill_cast(u):
        k = math.sin(u * math.pi)
        return {
            "Spine": {"rot": (-6 * k, 0, 0)},
            "Chest": {"rot": (-8 * k, -25 * k, 0)},
            "LeftUpperArm": {"rot": (105 * k, 0, -18)},
            "RightUpperArm": {"rot": (110 * k, 0, 18)},
            "LeftForearm": {"rot": (20, 0, 0)},
            "RightForearm": {"rot": (15, 0, 0)},
            "Hips": {"loc": (0, -0.06 * k, 0)},
        }
    specs["SkillCast"] = (0.6, False, skill_cast)

    specs["Hit"] = (0.3, False, lambda u: {
        "Chest": {"rot": (-22 * math.sin(u * math.pi), 0, 8 * math.sin(u * math.pi))},
        "Head": {"rot": (-14 * math.sin(u * math.pi), 0, 0)},
        "LeftUpperArm": {"rot": (25 * math.sin(u * math.pi), 0, -20)},
        "RightUpperArm": {"rot": (25 * math.sin(u * math.pi), 0, 20)},
    })

    def death(u):
        e = min(1.0, u * 1.25)
        return {
            "Hips": {"loc": (0, -0.62 * e, -0.18 * e), "rot": (-82 * e, 0, 0)},
            "Spine": {"rot": (-8 * e, 0, 0)},
            "LeftUpperLeg": {"rot": (28 * e, 0, -8)},
            "RightUpperLeg": {"rot": (18 * e, 0, 8)},
            "LeftLowerLeg": {"rot": (-24 * e, 0, 0)},
            "RightLowerLeg": {"rot": (-20 * e, 0, 0)},
            "LeftUpperArm": {"rot": (20 * e, 0, -35 * e)},
            "RightUpperArm": {"rot": (20 * e, 0, 35 * e)},
        }
    specs["Death"] = (0.65, False, death)

    def revive(u):
        e = 1.0 - u
        return death(e * 0.85)
    specs["Revive"] = (0.5, False, revive)

    for name, (dur, loop, fn) in specs.items():
        _make_nla_clip(arm, name, dur, fn, loop=loop, samples=16 if name in ("Walk", "Run") else 10)

    arm.animation_data.action = None
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    _ = existing
    return [t.name for t in arm.animation_data.nla_tracks]


# ---------------------------------------------------------------------------
# Game-specific node helpers
# ---------------------------------------------------------------------------

def add_ride_seat(mount_root_obj, loc_three):
    """Empty named RideSeat directly under mount root so seat.position.y = saddle height in meters."""
    pos_b = from_three(*loc_three)
    return empty("RideSeat", loc=pos_b, parent=mount_root_obj, size=0.15)


def tag_wing(obj, side="right", beast=False):
    """Name wing node so game code flaps it around local Z. Origin should be at wing hinge."""
    if beast:
        obj.name = "sb_wing_r" if side.startswith("r") else "sb_wing_l"
    else:
        obj.name = "wing_right" if side.startswith("r") else "wing_left"
    return obj


# ---------------------------------------------------------------------------
# Stats, GLB export and preview rendering
# ---------------------------------------------------------------------------

def scene_stats(arm=None):
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    tris = 0
    for o in meshes:
        me = o.data
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
    info = {
        "objects": len(bpy.data.objects),
        "meshCount": len(meshes),
        "triangles": tris,
        "materials": len(bpy.data.materials),
        "bones": len(arm.data.bones) if arm is not None else 0,
        "nlaClips": [t.name for t in arm.animation_data.nla_tracks] if (arm is not None and arm.animation_data) else [],
    }
    # Bounds in Blender space
    bpy.context.view_layer.update()
    mins = [1e9, 1e9, 1e9]
    maxs = [-1e9, -1e9, -1e9]
    for o in meshes:
        if o.name.startswith("Stage_"):
            continue
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            for i in range(3):
                mins[i] = min(mins[i], w[i])
                maxs[i] = max(maxs[i], w[i])
    info["boundsBlender"] = {"min": [round(v, 3) for v in mins], "max": [round(v, 3) for v in maxs]}
    info["sizeMetersThree"] = [round(maxs[0] - mins[0], 3), round(maxs[2] - mins[2], 3), round(maxs[1] - mins[1], 3)]
    return info


def export_glb(filepath, objects=None, animations=True):
    """Exports selected (or all non-stage) objects as GLB with Y-up and extras (userData)."""
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    bpy.ops.object.mode_set(mode="OBJECT") if bpy.context.object and bpy.context.object.mode != "OBJECT" else None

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
        # Include parent armature if any skinned/child object belongs to one
        for o in list(chosen):
            if o.parent and o.parent.type == "ARMATURE" and o.parent.name not in seen:
                seen.add(o.parent.name)
                chosen.append(o.parent)

    bpy.ops.object.select_all(action="DESELECT")
    for o in chosen:
        if o.name in bpy.context.view_layer.objects:
            o.select_set(True)
    arm_objs = [o for o in chosen if o.type == "ARMATURE"]
    if arm_objs:
        bpy.context.view_layer.objects.active = arm_objs[0]
    elif chosen:
        bpy.context.view_layer.objects.active = chosen[0]

    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    candidates = {
        "filepath": os.path.abspath(filepath),
        "export_format": "GLB",
        "use_selection": True,
        "export_yup": True,
        "export_extras": True,
        "export_apply": False,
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
    return {"path": filepath, "bytes": size, "objectsExported": len(chosen)}


def render_previews(out_dir, prefix="asset", views=("front_iso", "back_iso"), resolution=(640, 640), engine="BLENDER_EEVEE"):
    """
    Renders clean studio previews into out_dir and removes temporary studio objects afterwards.
    Views: front_iso, back_iso, side, front, top.
    """
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    old_engine = scene.render.engine
    old_rx, old_ry = scene.render.resolution_x, scene.render.resolution_y
    old_filepath = scene.render.filepath

    # Compute model center & size from mesh bounds
    bpy.context.view_layer.update()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    found = False
    for o in bpy.data.objects:
        if o.type == "MESH" and not o.name.startswith("Stage_"):
            found = True
            for c in o.bound_box:
                w = o.matrix_world @ Vector(c)
                mins = Vector((min(mins.x, w.x), min(mins.y, w.y), min(mins.z, w.z)))
                maxs = Vector((max(maxs.x, w.x), max(maxs.y, w.y), max(maxs.z, w.z)))
    if not found:
        mins, maxs = Vector((-0.5, -0.5, 0)), Vector((0.5, 0.5, 1.5))
    center = (mins + maxs) * 0.5
    size = max(maxs.x - mins.x, maxs.y - mins.y, maxs.z - mins.z, 0.5)
    dist = size * 2.4

    dirs = {
        "front_iso": Vector((0.65, -1.0, 0.55)),
        "back_iso": Vector((-0.65, 1.0, 0.55)),
        "side": Vector((1.2, -0.2, 0.25)),
        "front": Vector((0, -1.3, 0.15)),
        "top": Vector((0.05, -0.05, 1.5)),
    }

    scene.render.engine = engine
    scene.render.resolution_x, scene.render.resolution_y = resolution
    if hasattr(scene, "eevee"):
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 16

    # World background soft neutral
    world = scene.world or bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.16, 0.18, 0.21, 1.0)
        bg.inputs["Strength"].default_value = 0.7

    studio_objs = []
    # Ground disc
    gmat = mat("Stage_GroundMat", "#2b3138", roughness=0.95, double_sided=False)
    ground = cyl("Stage_Ground", r_bottom=size * 1.6, r_top=size * 1.6, height=0.02, segments=48, loc=(center.x, center.y, mins.z - 0.012), material=gmat)
    studio_objs.append(ground)

    # Three soft lights
    for i, (off, energy, sz_l) in enumerate([
        (Vector((1.2, -1.4, 1.8)), 900, size * 1.4),
        (Vector((-1.4, -0.8, 1.0)), 450, size * 1.2),
        (Vector((0.2, 1.4, 1.6)), 650, size * 1.3),
    ]):
        ldata = bpy.data.lights.new(f"Stage_Light{i}", type="AREA")
        ldata.energy = energy * max(0.5, size)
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
        target = center.copy()
        cam.location = center + d.normalized() * dist
        cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
        out = os.path.join(out_dir, f"{prefix}_{v}.png")
        scene.render.filepath = out
        scene.render.image_settings.file_format = "PNG"
        bpy.ops.render.render(write_still=True)
        saved.append(out)

    for o in studio_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    scene.render.engine = old_engine
    scene.render.resolution_x, scene.render.resolution_y = old_rx, old_ry
    scene.render.filepath = old_filepath
    scene.camera = None
    return saved
