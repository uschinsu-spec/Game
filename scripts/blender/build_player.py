"""
Build the upgraded player cultivator model with asset_kit.py and export it to
public/assets/models/player/player.glb.

Upgrades over ak.build_cultivator_player():
- layered hanfu robe (crossed collar, ivory front panel, gold trims, layered skirt)
- curved pauldrons with gold rims and spikes, flared sleeves + vambraces
- refined head: jaw, ears, nose, eyes, brows, bangs, side locks, gold circlet,
  topknot crown, jade hairpin, gold-tied ponytail
- flowing cape with gold hem and cloud motifs, twin back sash streamers
- upgraded single-material spirit sword (DefaultWeaponMesh) + detailed ground halo
- meshes grouped per (bone, bodyRegion, material) to cut draw calls

Run:
    node scripts/blender-mcp-call.mjs --exec full --py-file scripts/blender/build_player.py
"""
import math
import os
import sys
from collections import OrderedDict

from mathutils import Matrix

AK_DIR = os.path.join(os.getcwd(), "scripts", "blender")
if AK_DIR not in sys.path:
    sys.path.insert(0, AK_DIR)

import bpy  # noqa: E402
import asset_kit as ak  # noqa: E402
from asset_kit import (  # noqa: E402
    mat, box3, cyl3, cone3, sphere3, torus3, segment3,
    body_region, bind_rigid,
)

OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models", "player"))
PREVIEW_DIR = os.path.abspath(os.path.join("tmp", "player_previews"))


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def halo_ring(name, major_r, minor_r, pos_three, material, major_seg=20, minor_seg=4):
    """Flat ring built in local XY with node rotated -90 X so .rotation.z spins it flat."""
    vt = []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            rr = major_r + minor_r * math.cos(b)
            vt.append((rr * math.cos(a), rr * math.sin(a), minor_r * math.sin(b)))
    vb = ak._from_three_local_verts(vt)
    faces = []
    for i in range(major_seg):
        for j in range(minor_seg):
            i2, j2 = (i + 1) % major_seg, (j + 1) % minor_seg
            faces.append((i * minor_seg + j, i2 * minor_seg + j, i2 * minor_seg + j2, i * minor_seg + j2))
    return ak._finish_mesh(name, vb, faces, material, False, ak.from_three(pos_three), (-math.pi / 2, 0, 0))


def build_halo(m_halo):
    """Single mesh named `halo`: outer ring + inner ring + 8 compass ticks, one material."""
    pieces = [
        halo_ring("halo", 0.62, 0.020, (0, 0.04, 0), m_halo, major_seg=20, minor_seg=3),
    ]
    for k in range(4):
        deg = k * 90
        a = math.radians(deg)
        pieces.append(box3(
            f"halo_tick{k}", size=(0.105, 0.006, 0.024),
            pos=(0.62 * math.cos(a), 0.04, 0.62 * math.sin(a)),
            rot=(0, -deg, 0), material=m_halo,
        ))
    halo = ak.join_meshes(pieces, "halo")
    bpy.context.view_layer.update()
    return halo


def build_spirit_sword(name, m_blade, length=1.05):
    """Single joined mesh, single material, grip at origin, blade along +Z."""
    parts = [
        box3(name + "_Blade", size=(0.070, 0.030, length * 0.80), pos=(0, 0, length * 0.45), material=m_blade),
        box3(name + "_Ridge", size=(0.018, 0.040, length * 0.62), pos=(0, 0, length * 0.40), material=m_blade),
        box3(name + "_Guard", size=(0.24, 0.055, 0.06), pos=(0, 0, 0.075), material=m_blade),
        cyl3(name + "_Hilt", r_bottom=0.026, r_top=0.023, height=0.20, segments=6,
             pos=(0, 0, -0.035), axis="z", material=m_blade),
        sphere3(name + "_Pommel", 0.038, (0, 0, -0.150), scale=(1, 1, 1.15), material=m_blade, subdiv=1),
    ]
    tip = cone3(name + "_Tip", radius=0.046, height=length * 0.20, segments=4,
                pos=(0, 0, length * 0.94), axis="z", material=m_blade)
    tip.scale.z = 0.55
    parts.append(tip)
    for sx, lbl in ((-1, "L"), (1, "R")):
        parts.append(sphere3(name + "_GuardOrb" + lbl, 0.032, (sx * 0.135, 0, 0.075), material=m_blade, subdiv=1))
    bpy.context.view_layer.update()
    sword = ak.join_meshes(parts, name)
    bpy.context.view_layer.update()
    for v in sword.data.vertices:
        v.co = sword.matrix_world @ v.co
    sword.data.update()
    sword.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()
    return sword


# ---------------------------------------------------------------------------
# Player
# ---------------------------------------------------------------------------
def build_player():
    m_robe = mat("Player_Robe", "#1b6d67", roughness=0.76)
    m_robe_dark = mat("Player_RobeDark", "#134b48", roughness=0.82)
    m_inner = mat("Player_Inner", "#e8e2d4", roughness=0.85)
    m_trim = mat("Player_Trim", "#d8ad56", metallic=0.4, roughness=0.38)
    m_skin = mat("Player_Skin", "#f1c7a6", roughness=0.8)
    m_hair = mat("Player_Hair", "#1b1d24", roughness=0.86)
    m_pants = mat("Player_Pants", "#2b2e36", roughness=0.84)
    m_boot = mat("Player_Boot", "#23262e", roughness=0.72)
    m_jade = mat("Player_Jade", "#63d9b8", roughness=0.3, emission="#46e0b8", emission_strength=0.3)
    m_sword = mat("Player_SwordGlow", "#cfeee6", metallic=0.55, roughness=0.25, emission="#46e0b8", emission_strength=0.7)
    m_halo = mat("Player_Halo", "#46e0b8", roughness=0.5, emission="#46e0b8", emission_strength=1.0,
                 alpha=0.55, double_sided=True)

    arm = ak.build_armature("HeroArmature", ak.canonical_humanoid_bones())
    parts = []

    def part(o, bone, region):
        parts.append((o, bone, region))
        return o

    # ------------------------------------------------------------------ Torso
    part(cyl3("Torso", r_bottom=0.245, r_top=0.285, height=0.50, segments=8, pos=(0, 1.31, 0), material=m_robe), "Chest", "torso")
    part(sphere3("ChestSlope", 0.25, (0, 1.53, 0), scale=(1.12, 0.5, 0.86), material=m_robe, subdiv=1), "Chest", "torso")
    part(box3("InnerRobeFront", (0.15, 0.40, 0.05), (0, 1.30, 0.245), material=m_inner), "Chest", "torso")
    # Inner ivory V collar
    part(box3("CollarL", (0.070, 0.30, 0.03), (-0.045, 1.43, 0.256), (0, 0, 22), m_inner), "Chest", "torso")
    part(box3("CollarR", (0.070, 0.30, 0.03), (0.045, 1.43, 0.256), (0, 0, -22), m_inner), "Chest", "torso")
    # Outer dark robe collar with gold edge
    part(box3("CollarOuterL", (0.060, 0.30, 0.032), (-0.105, 1.46, 0.246), (0, 0, 26), m_robe_dark), "Chest", "torso")
    part(box3("CollarOuterR", (0.060, 0.30, 0.032), (0.105, 1.46, 0.246), (0, 0, -26), m_robe_dark), "Chest", "torso")
    part(box3("CollarGoldL", (0.018, 0.28, 0.030), (-0.155, 1.47, 0.238), (0, 0, 27), m_trim), "Chest", "torso")
    part(box3("CollarGoldR", (0.018, 0.28, 0.030), (0.155, 1.47, 0.238), (0, 0, -27), m_trim), "Chest", "torso")
    # Chest jade emblem
    part(box3("ChestJadeFrame", (0.11, 0.15, 0.02), (0, 1.19, 0.248), material=m_trim), "Chest", "torso")
    part(sphere3("ChestJade", 0.040, (0, 1.19, 0.262), scale=(1, 1.25, 0.45), material=m_jade, subdiv=1), "Chest", "torso")
    # Back emblem (tagged 'back' so armor does not hide it with the torso)
    part(box3("BackEmblem", (0.16, 0.16, 0.025), (0, 1.36, -0.243), (0, 0, 45), m_trim), "Chest", "back")
    part(box3("BackEmblemJade", (0.085, 0.085, 0.02), (0, 1.36, -0.254), (0, 0, 45), m_jade), "Chest", "back")
    part(box3("CapeCollar", (0.50, 0.11, 0.07), (0, 1.545, -0.215), (14, 0, 0), m_robe_dark), "Chest", "back")

    # ------------------------------------------------------- Waist / Hips
    part(cyl3("WaistSash", 0.272, 0.262, 0.13, segments=8, pos=(0, 1.06, 0), material=m_robe_dark), "Hips", "legs")
    part(cyl3("BeltBand", 0.282, 0.278, 0.05, segments=8, pos=(0, 1.075, 0), material=m_trim), "Hips", "legs")
    part(cyl3("BeltBandLow", 0.284, 0.281, 0.022, segments=8, pos=(0, 1.015, 0), material=m_trim), "Hips", "legs")
    part(box3("SashKnot", (0.11, 0.085, 0.055), (0, 1.07, 0.272), material=m_trim), "Hips", "legs")
    part(sphere3("WaistJade", 0.042, (0, 1.068, 0.303), scale=(1, 1.15, 0.5), material=m_jade, subdiv=1), "Hips", "legs")
    for sx, lbl in ((-1, "L"), (1, "R")):
        part(box3(f"SashTail{lbl}", (0.055, 0.34, 0.028), (sx * 0.048, 0.90, 0.288), (-8, 0, sx * 4), m_robe_dark), "Hips", "legs")
        part(box3(f"SashTip{lbl}", (0.058, 0.05, 0.032), (sx * 0.063, 0.732, 0.312), (-8, 0, sx * 4), m_trim), "Hips", "legs")
        part(cone3(f"Tassel{lbl}", 0.020, 0.09, segments=5, pos=(sx * 0.115, 0.985, 0.268), rot=(180, 0, 0), material=m_trim), "Hips", "legs")

    # ------------------------------------------------------------- Robe skirt
    part(cyl3("UnderSkirt", 0.36, 0.255, 0.76, segments=8, pos=(0, 0.68, 0), material=m_pants), "Robe", "legs")
    part(cyl3("RobeSkirt", 0.405, 0.262, 0.80, segments=8, pos=(0, 0.66, 0), material=m_robe), "Robe", "legs")
    part(cyl3("RobeHem", 0.412, 0.392, 0.075, segments=8, pos=(0, 0.30, 0), material=m_trim), "Robe", "legs")
    part(box3("RobeFrontPanel", (0.20, 0.70, 0.028), (0, 0.66, 0.330), (-10, 0, 0), m_inner), "Robe", "legs")
    part(box3("FrontPanelEdgeL", (0.022, 0.70, 0.030), (-0.095, 0.66, 0.331), (-10, 0, 0), m_trim), "Robe", "legs")
    part(box3("FrontPanelEdgeR", (0.022, 0.70, 0.030), (0.095, 0.66, 0.331), (-10, 0, 0), m_trim), "Robe", "legs")
    part(box3("FrontPanelMotif", (0.075, 0.075, 0.02), (0, 0.46, 0.378), (-10, 0, 45), m_trim), "Robe", "legs")
    part(box3("RobeBackPanel", (0.26, 0.68, 0.028), (0, 0.66, -0.330), (10, 0, 0), m_robe_dark), "Robe", "legs")

    # -------------------------------------------------------------- Cape / ribbon
    part(box3("CapeCloth", (0.46, 0.80, 0.03), (0, 1.15, -0.305), (5, 0, 0), m_robe_dark), "Cape", "back")
    part(box3("CapeSideL", (0.15, 0.66, 0.028), (-0.275, 1.03, -0.300), (7, 0, 9), m_robe), "Cape", "back")
    part(box3("CapeSideR", (0.15, 0.66, 0.028), (0.275, 1.03, -0.300), (7, 0, -9), m_robe), "Cape", "back")
    part(box3("CapeTrimL", (0.03, 0.74, 0.034), (-0.15, 1.15, -0.322), (5, 0, 0), m_trim), "Cape", "back")
    part(box3("CapeTrimR", (0.03, 0.74, 0.034), (0.15, 1.15, -0.322), (5, 0, 0), m_trim), "Cape", "back")
    part(box3("CapeHem", (0.47, 0.055, 0.036), (0, 0.775, -0.336), (5, 0, 0), m_trim), "Cape", "back")
    part(box3("CapeMotifTop", (0.09, 0.09, 0.02), (0, 1.30, -0.322), (5, 0, 45), m_trim), "Cape", "back")
    part(box3("CapeMotifL", (0.06, 0.06, 0.02), (-0.14, 1.06, -0.338), (5, 0, 45), m_trim), "Cape", "back")
    part(box3("CapeMotifR", (0.06, 0.06, 0.02), (0.14, 1.06, -0.338), (5, 0, 45), m_trim), "Cape", "back")
    part(box3("RibbonTailA", (0.08, 0.58, 0.02), (-0.05, 1.09, -0.383), (6, 0, 4), m_trim), "Ribbon", "back")
    part(box3("RibbonTailB", (0.08, 0.52, 0.02), (0.055, 1.07, -0.378), (6, 0, -4), m_jade), "Ribbon", "back")

    # ----------------------------------------------------------------- Head
    part(cyl3("NeckMesh", 0.060, 0.056, 0.14, segments=6, pos=(0, 1.645, 0), material=m_skin), "Neck", "head")
    part(sphere3("HeadMesh", 0.165, (0, 1.865, 0.012), scale=(0.92, 1.05, 0.95), material=m_skin, subdiv=2), "Head", "head")
    part(sphere3("Jaw", 0.095, (0, 1.80, 0.055), scale=(0.9, 0.82, 0.95), material=m_skin, subdiv=1), "Head", "head")
    part(sphere3("Nose", 0.020, (0, 1.845, 0.172), scale=(0.8, 1.0, 0.9), material=m_skin, subdiv=1), "Head", "head")
    part(box3("Mouth", (0.045, 0.008, 0.012), (0, 1.795, 0.148), material=m_hair), "Head", "head")
    for sx, lbl in ((-1, "L"), (1, "R")):
        part(sphere3(f"Ear{lbl}", 0.034, (sx * 0.150, 1.865, 0.005), scale=(0.45, 0.95, 0.75), material=m_skin, subdiv=1), "Head", "head")
        part(box3(f"Eye{lbl}", (0.042, 0.014, 0.016), (sx * 0.060, 1.875, 0.155), (0, 0, sx * -8), m_hair), "Head", "head")
        part(box3(f"Brow{lbl}", (0.058, 0.013, 0.016), (sx * 0.062, 1.905, 0.152), (0, 0, sx * -12), m_hair), "Head", "head")
        part(box3(f"Bang{lbl}", (0.10, 0.055, 0.05), (sx * 0.078, 1.972, 0.128), (0, sx * 24, sx * 16), m_hair), "Head", "head")
        part(sphere3("PinFinial" + lbl, 0.030, (sx * 0.157, 2.115, -0.03), material=m_jade, subdiv=1), "Head", "head")
    part(segment3("SideLockL", (-0.148, 1.925, 0.045), (-0.155, 1.705, 0.06), 0.027, 0.010, segments=5, material=m_hair), "Head", "head")
    part(segment3("SideLockR", (0.148, 1.925, 0.045), (0.155, 1.705, 0.06), 0.027, 0.010, segments=5, material=m_hair), "Head", "head")
    part(sphere3("HairCap", 0.176, (0, 1.902, -0.026), scale=(1.0, 0.93, 1.0), material=m_hair, subdiv=2), "Head", "head")
    part(sphere3("HairBack", 0.15, (0, 1.82, -0.075), scale=(0.95, 1.15, 0.75), material=m_hair, subdiv=1), "Head", "head")
    part(sphere3("BangMid", 0.055, (0.01, 1.985, 0.135), scale=(1.5, 0.7, 0.6), material=m_hair, subdiv=1), "Head", "head")
    part(torus3("Headband", 0.170, 0.015, (0, 1.948, 0.0), (10, 0, 0), m_trim, major_seg=12, minor_seg=3), "Head", "head")
    part(sphere3("ForeheadGem", 0.026, (0, 1.94, 0.168), scale=(1, 1.25, 0.5), material=m_jade, subdiv=1), "Head", "head")
    part(cyl3("HairBun", 0.074, 0.058, 0.16, segments=6, pos=(0, 2.105, -0.03), material=m_hair), "Head", "head")
    part(sphere3("BunCap", 0.060, (0, 2.185, -0.03), scale=(1, 0.75, 1), material=m_hair, subdiv=1), "Head", "head")
    part(torus3("BunCrown", 0.072, 0.017, (0, 2.055, -0.03), material=m_trim, major_seg=8, minor_seg=3), "Head", "head")
    part(box3("HairPin", (0.30, 0.022, 0.022), (0, 2.115, -0.03), material=m_trim), "Head", "head")
    # Ponytail on the secondary Hair bone (driven procedurally by PlayerAnimator)
    part(segment3("PonytailA", (0, 2.02, -0.12), (0, 1.88, -0.215), 0.045, 0.062, segments=5, material=m_hair), "Hair", "head")
    part(segment3("PonytailB", (0, 1.88, -0.215), (0, 1.66, -0.245), 0.062, 0.050, segments=5, material=m_hair), "Hair", "head")
    part(segment3("PonytailC", (0, 1.66, -0.245), (0, 1.46, -0.215), 0.050, 0.014, segments=5, material=m_hair), "Hair", "head")
    part(torus3("PonytailTie", 0.050, 0.014, (0, 2.00, -0.134), (-146, 0, 0), m_trim, major_seg=8, minor_seg=3), "Hair", "head")

    # ----------------------------------------------------------------- Arms
    for side, sx in (("Left", -1), ("Right", 1)):
        # Shoulder: layered pauldron with gold rim + upturned tip
        part(sphere3(f"{side}Pauldron", 0.14, (sx * 0.36, 1.60, 0), scale=(1.2, 0.68, 1.1), material=m_robe_dark, subdiv=2), f"{side}Shoulder", "arms")
        part(sphere3(f"{side}PauldronLower", 0.10, (sx * 0.44, 1.54, 0), scale=(0.9, 0.55, 1.0), material=m_robe, subdiv=1), f"{side}Shoulder", "arms")
        part(box3(f"{side}PauldronRim", (0.05, 0.11, 0.26), (sx * 0.468, 1.585, 0), (0, 0, sx * -22), m_trim), f"{side}Shoulder", "arms")
        part(cone3(f"{side}PauldronTip", 0.048, 0.17, segments=5, pos=(sx * 0.49, 1.71, 0), rot=(0, 0, sx * -28), material=m_trim), f"{side}Shoulder", "arms")
        # Upper arm: flared sleeve, gold cuff, outer drape
        part(cyl3(f"{side}UpperSleeve", 0.108, 0.088, 0.34, segments=6, pos=(sx * 0.36, 1.42, 0), material=m_robe), f"{side}UpperArm", "arms")
        part(cyl3(f"{side}SleeveCuff", 0.112, 0.110, 0.045, segments=6, pos=(sx * 0.36, 1.285, 0), material=m_trim), f"{side}UpperArm", "arms")
        part(box3(f"{side}SleeveDrape", (0.035, 0.24, 0.14), (sx * 0.468, 1.40, -0.01), (0, 0, sx * -6), m_robe), f"{side}UpperArm", "arms")
        # Forearm: dark bracer with gold bands, jade vambrace plate
        part(cyl3(f"{side}Bracer", 0.077, 0.062, 0.24, segments=6, pos=(sx * 0.36, 1.135, 0), material=m_robe_dark), f"{side}Forearm", "arms")
        part(cyl3(f"{side}BracerBandTop", 0.081, 0.079, 0.032, segments=6, pos=(sx * 0.36, 1.24, 0), material=m_trim), f"{side}Forearm", "arms")
        part(cyl3(f"{side}BracerBandLow", 0.077, 0.075, 0.028, segments=6, pos=(sx * 0.36, 1.03, 0), material=m_trim), f"{side}Forearm", "arms")
        part(box3(f"{side}Vambrace", (0.04, 0.18, 0.115), (sx * 0.425, 1.13, 0), material=m_robe), f"{side}Forearm", "arms")
        # Hand
        part(sphere3(f"{side}HandMesh", 0.058, (sx * 0.36, 0.985, 0.012), scale=(0.85, 1.0, 1.0), material=m_skin, subdiv=1), f"{side}Hand", "arms")
        part(sphere3(f"{side}Thumb", 0.024, (sx * 0.325, 0.992, 0.048), scale=(0.9, 1.1, 0.9), material=m_skin, subdiv=1), f"{side}Hand", "arms")
        # Legs
        part(cyl3(f"{side}Thigh", 0.090, 0.080, 0.40, segments=6, pos=(sx * 0.13, 0.60, 0), material=m_pants), f"{side}UpperLeg", "legs")
        part(cyl3(f"{side}Shin", 0.072, 0.060, 0.32, segments=6, pos=(sx * 0.13, 0.215, 0.008), material=m_pants), f"{side}LowerLeg", "legs")
        # Boots
        part(box3(f"{side}Boot", (0.150, 0.115, 0.26), (sx * 0.13, 0.062, 0.045), material=m_boot), f"{side}Foot", "feet")
        part(box3(f"{side}BootToe", (0.152, 0.06, 0.06), (sx * 0.13, 0.045, 0.155), material=m_trim), f"{side}Foot", "feet")
        part(cyl3(f"{side}BootCuff", 0.088, 0.100, 0.10, segments=6, pos=(sx * 0.13, 0.155, 0.005), material=m_robe_dark), f"{side}Foot", "feet")
        part(cyl3(f"{side}BootBand", 0.104, 0.103, 0.028, segments=6, pos=(sx * 0.13, 0.198, 0.005), material=m_trim), f"{side}Foot", "feet")

    # ------------------------------- Merge per (bone, region, material), bind rigid
    groups = OrderedDict()
    for o, bone, region in parts:
        mname = o.data.materials[0].name if o.data.materials else "none"
        groups.setdefault((bone, region, mname), []).append(o)
    bound = []
    for (bone, region, mname), objs in groups.items():
        merged = ak.join_meshes(objs, f"Player_{bone}_{region}_{mname}") if len(objs) > 1 else objs[0]
        body_region(merged, region)
        bind_rigid(merged, arm, bone)
        bound.append(merged)

    sockets = ak.add_player_sockets(arm)

    # DefaultWeaponMesh: one Mesh, one MeshStandardMaterial, grip at origin, blade +Z
    sword = build_spirit_sword("DefaultWeaponMesh", m_sword, length=1.05)
    body_region(sword, "weapon")
    sr = sockets["Socket_RightHand"]
    sword.parent = sr
    sword.parent_type = "OBJECT"
    sword.matrix_parent_inverse = Matrix.Identity(4)
    sword.location = (0, 0, 0)
    sword.rotation_euler = (0, 0, 0)

    halo = build_halo(m_halo)
    _ = bound
    bpy.context.view_layer.update()
    return arm, halo


ak.reset_scene()
arm, halo = build_player()
clips = ak.add_player_animations(arm)

glb_path = os.path.join(OUT_DIR, "player.glb")

# Render previews at REST pose: the stacked NLA tracks would otherwise evaluate the
# top clip (Revive, frame 1 = lying pose) during the render.
for tr in arm.animation_data.nla_tracks:
    tr.mute = True
ak._apply_pose(arm, {})
bpy.context.scene.frame_set(1)
bpy.context.view_layer.update()
ak.render_previews(PREVIEW_DIR, prefix="player", views=("front_iso", "back_iso", "side"))
for tr in arm.animation_data.nla_tracks:
    tr.mute = False
ak._apply_pose(arm, {})
bpy.context.view_layer.update()

result = ak.finish(
    glb_path,
    arm=arm,
    animations=True,
    extra={"asset": "player"},
)
print("PLAYER_DONE clips=" + ",".join(clips))
