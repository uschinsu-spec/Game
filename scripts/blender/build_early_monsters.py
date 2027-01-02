"""
Build early-game enemy models (Thanh Vân Sơn, realm 1) with asset_kit.py and
export GLBs into public/assets/models/monsters/<id>.glb.

Run:
    node scripts/blender-mcp-call.mjs --exec full --py-file scripts/blender/build_early_monsters.py
"""
import os
import sys

AK_DIR = os.path.join(os.getcwd(), "scripts", "blender")
if AK_DIR not in sys.path:
    sys.path.insert(0, AK_DIR)

import asset_kit as ak  # noqa: E402
from asset_kit import (  # noqa: E402
    mat, empty, box3, cyl3, cone3, sphere3, segment3, torus3,
)

OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models", "monsters"))
PREVIEW_DIR = os.path.abspath(os.path.join("tmp", "monster_previews"))


# ---------------------------------------------------------------------------
# Hắc Lang (reuse the kit wolf, colours from data/monsters/monsters.json)
# ---------------------------------------------------------------------------
def build_hac_lang():
    return ak.build_wolf_monster(palette={
        "body": "#2d3138",
        "accent": "#9d2b2b",
        "mane": "#1c1e24",
        "fang": "#e9e4d8",
    })


# ---------------------------------------------------------------------------
# Linh Hồ - spirit fox with two glowing teal tails
# ---------------------------------------------------------------------------
def build_linh_ho():
    m_body = mat("Fox_Body", "#d9d0c1", roughness=0.78)
    m_accent = mat("Fox_Accent", "#45b8b0", roughness=0.4, emission="#45b8b0", emission_strength=0.75)

    root = empty("SpiritFoxMonsterRoot", size=0.25)

    # Body first (material 1), accent second (material 2)
    sphere3("FoxTorso", 0.30, (0, 0.62, -0.02), scale=(0.85, 0.86, 1.5), material=m_body, parent=root, subdiv=2)
    sphere3("FoxChestGlow", 0.15, (0, 0.68, 0.38), scale=(1.1, 1.0, 0.8), material=m_accent, parent=root, subdiv=1)

    # Neck + head facing +Z
    segment3("FoxNeck", (0, 0.72, 0.36), (0, 0.98, 0.56), 0.17, 0.12, segments=7, material=m_body, parent=root)
    sphere3("FoxHead", 0.24, (0, 1.04, 0.66), scale=(0.95, 0.9, 1.05), material=m_body, parent=root, subdiv=2)
    cone3("FoxSnout", 0.11, 0.32, segments=6, pos=(0, 0.99, 0.96), axis="z", material=m_body, parent=root)
    sphere3("FoxNose", 0.035, (0, 0.99, 1.11), material=m_accent, parent=root, subdiv=1)

    for sx, sname in ((-1, "L"), (1, "R")):
        cone3(f"FoxEar{sname}", 0.10, 0.34, segments=4, pos=(sx * 0.15, 1.34, 0.56), rot=(0, 0, sx * -14), material=m_body, parent=root)
        cone3(f"FoxEarInner{sname}", 0.06, 0.22, segments=4, pos=(sx * 0.15, 1.33, 0.60), rot=(0, 0, sx * -14), material=m_accent, parent=root)
        sphere3(f"FoxEye{sname}", 0.04, (sx * 0.105, 1.08, 0.84), material=m_accent, parent=root, subdiv=1)
        # Cheek fur tufts
        cone3(f"FoxCheek{sname}", 0.07, 0.2, segments=4, pos=(sx * 0.22, 0.98, 0.60), rot=(0, 0, sx * -80), material=m_body, parent=root)
        # Shoulder tufts
        sphere3(f"FoxShoulder{sname}", 0.13, (sx * 0.24, 0.76, 0.26), scale=(0.9, 1.0, 1.35), material=m_body, parent=root, subdiv=1)

    # Forehead gem
    sphere3("FoxGem", 0.055, (0, 1.20, 0.78), material=m_accent, parent=root, subdiv=1)

    # Legs + paws
    for sx in (-1, 1):
        for zoff in (0.34, -0.36):
            cyl3(f"FoxLeg_{sx}_{zoff}", r_bottom=0.065, r_top=0.095, height=0.58, segments=6,
                 pos=(sx * 0.20, 0.29, zoff), material=m_body, parent=root)
            box3(f"FoxPaw_{sx}_{zoff}", (0.16, 0.09, 0.22), (sx * 0.20, 0.045, zoff + 0.03), material=m_body, parent=root)

    # Two glowing tails sweeping up and back
    for sx, sname in ((-1, "L"), (1, "R")):
        segment3(f"FoxTailBase{sname}", (sx * 0.06, 0.66, -0.38), (sx * 0.22, 1.02, -0.86), 0.095, 0.15, segments=6, material=m_accent, parent=root)
        segment3(f"FoxTailTip{sname}", (sx * 0.22, 1.02, -0.86), (sx * 0.36, 1.40, -1.02), 0.15, 0.01, segments=6, material=m_accent, parent=root)

    ak.bpy.context.view_layer.update()
    return root


# ---------------------------------------------------------------------------
# Sơn Xà - mountain viper, green scales with red accents
# ---------------------------------------------------------------------------
def build_son_xa():
    m_body = mat("Snake_Body", "#465e3d", roughness=0.62)
    m_accent = mat("Snake_Accent", "#d9534f", roughness=0.42, emission="#d9534f", emission_strength=0.55)

    root = empty("MountainSnakeRoot", size=0.25)

    # Coiled body made of overlapping low-poly spheres (S-curve, tail at -Z)
    coils = [
        (0.00, 0.09, -0.98, 0.09),
        (0.18, 0.11, -0.74, 0.13),
        (-0.22, 0.12, -0.50, 0.16),
        (0.24, 0.14, -0.22, 0.18),
        (-0.20, 0.16, 0.06, 0.20),
        (0.12, 0.20, 0.34, 0.215),
    ]
    for i, (x, y, z, r) in enumerate(coils):
        sphere3(f"SnakeCoil{i}", r, (x, y, z), scale=(1.0, 0.92, 1.05), material=m_body, parent=root, subdiv=1)
    # Tail tip
    segment3("SnakeTailTip", (0.02, 0.09, -1.22), (0.0, 0.09, -0.96), 0.01, 0.09, segments=5, material=m_body, parent=root)

    # Mid-body accent diamonds on the back
    for i, (x, y, z, r) in enumerate(coils[1:]):
        sphere3(f"SnakeMark{i}", 0.065, (x, y + r * 0.86, z), scale=(1.2, 0.5, 1.4), material=m_accent, parent=root, subdiv=1)

    # Raised neck
    segment3("SnakeNeck", (0.12, 0.20, 0.34), (0.03, 0.66, 0.56), 0.215, 0.17, segments=7, material=m_body, parent=root)

    # Flared hood
    sphere3("SnakeHood", 0.34, (0.01, 0.74, 0.60), scale=(1.2, 0.95, 0.5), material=m_body, parent=root, subdiv=2)
    for sx, sname in ((-1, "L"), (1, "R")):
        sphere3(f"SnakeHoodMark{sname}", 0.12, (sx * 0.24, 0.76, 0.70), scale=(0.9, 1.1, 0.35), material=m_accent, parent=root, subdiv=1)

    # Head facing +Z
    sphere3("SnakeHead", 0.20, (0.0, 0.84, 0.84), scale=(0.95, 0.78, 1.15), material=m_body, parent=root, subdiv=2)
    sphere3("SnakeSnout", 0.14, (0.0, 0.80, 1.04), scale=(0.9, 0.7, 1.1), material=m_body, parent=root, subdiv=1)
    for sx, sname in ((-1, "L"), (1, "R")):
        sphere3(f"SnakeEye{sname}", 0.042, (sx * 0.11, 0.90, 0.98), material=m_accent, parent=root, subdiv=1)
        cone3(f"SnakeBrow{sname}", 0.055, 0.20, segments=4, pos=(sx * 0.13, 1.00, 0.86), rot=(-20, 0, sx * -35), material=m_accent, parent=root)
        cone3(f"SnakeFang{sname}", 0.028, 0.14, segments=4, pos=(sx * 0.055, 0.73, 1.08), rot=(180, 0, 0), material=m_accent, parent=root)
        # Forked tongue
        box3(f"SnakeTongue{sname}", (0.022, 0.02, 0.20), (sx * 0.035, 0.70, 1.24), (0, sx * -16, 0), m_accent, parent=root)

    # Dorsal ridge spikes on the neck
    for i, y in enumerate((0.42, 0.56, 0.68)):
        cone3(f"SnakeNeckSpike{i}", 0.055, 0.18, segments=4, pos=(0.08 - i * 0.02, y + 0.16, 0.48), rot=(-30, 0, 0), material=m_accent, parent=root)

    ak.bpy.context.view_layer.update()
    return root


# ---------------------------------------------------------------------------
# Mộc Tinh Linh - walking wood spirit with glowing jade core and leaf crown
# ---------------------------------------------------------------------------
def build_moc_tinh_linh():
    m_body = mat("Wood_Body", "#3e6b48", roughness=0.86)
    m_accent = mat("Wood_Accent", "#a8f075", roughness=0.38, emission="#a8f075", emission_strength=0.8)

    root = empty("WoodSpiritRoot", size=0.25)

    # Root feet
    for sx, sz in ((-1, 1), (1, 1), (-1, -1), (1, -1)):
        segment3(f"WoodRoot_{sx}_{sz}", (0, 0.26, 0), (sx * 0.36, 0.03, sz * 0.24), 0.12, 0.045, segments=5, material=m_body, parent=root)

    # Trunk body
    cyl3("WoodTrunk", r_bottom=0.30, r_top=0.22, height=0.72, segments=7, pos=(0, 0.52, 0), material=m_body, parent=root)
    sphere3("WoodTorso", 0.34, (0, 0.92, 0), scale=(1.0, 1.2, 0.92), material=m_body, parent=root, subdiv=2)

    # Glowing face carved in the trunk
    for sx, sname in ((-1, "L"), (1, "R")):
        sphere3(f"WoodEye{sname}", 0.058, (sx * 0.11, 1.00, 0.29), scale=(1.1, 0.8, 0.5), material=m_accent, parent=root, subdiv=1)
    box3("WoodMouth", (0.14, 0.045, 0.04), (0, 0.86, 0.31), material=m_accent, parent=root)
    sphere3("WoodCore", 0.085, (0, 0.74, 0.27), scale=(0.9, 1.2, 0.5), material=m_accent, parent=root, subdiv=1)

    # Branch arms with twig claws
    for sx, sname in ((-1, "L"), (1, "R")):
        segment3(f"WoodArm{sname}", (sx * 0.26, 1.04, 0), (sx * 0.56, 0.90, 0.10), 0.09, 0.065, segments=6, material=m_body, parent=root)
        segment3(f"WoodArmTip{sname}", (sx * 0.56, 0.90, 0.10), (sx * 0.72, 1.10, 0.22), 0.065, 0.02, segments=5, material=m_body, parent=root)
        segment3(f"WoodClaw{sname}", (sx * 0.56, 0.90, 0.10), (sx * 0.68, 0.72, 0.24), 0.05, 0.02, segments=5, material=m_body, parent=root)

    # Leaf crown
    sphere3("WoodCrownCore", 0.22, (0, 1.38, 0), scale=(1.15, 0.85, 1.0), material=m_body, parent=root, subdiv=1)
    for i, (x, y, z, r) in enumerate((
        (0.00, 1.52, 0.00, 0.26),
        (-0.26, 1.34, 0.04, 0.20),
        (0.27, 1.36, -0.02, 0.20),
        (0.04, 1.30, -0.22, 0.19),
    )):
        sphere3(f"WoodLeaf{i}", r, (x, y, z), scale=(1.1, 0.72, 1.05), material=m_accent, parent=root, subdiv=1)
    cone3("WoodSprout", 0.12, 0.40, segments=5, pos=(0, 1.84, 0), material=m_accent, parent=root)

    # Floating spirit wisps
    sphere3("WoodWispL", 0.055, (-0.48, 1.42, 0.18), material=m_accent, parent=root, subdiv=0)
    sphere3("WoodWispR", 0.045, (0.52, 1.56, -0.10), material=m_accent, parent=root, subdiv=0)

    ak.bpy.context.view_layer.update()
    return root


# ---------------------------------------------------------------------------
# Thiết Giáp Yêu - elite armoured golem with gold glowing core
# ---------------------------------------------------------------------------
def build_thiet_giap_yeu():
    m_body = mat("Golem_Body", "#49545c", roughness=0.55, metallic=0.55)
    m_accent = mat("Golem_Accent", "#e0a943", roughness=0.35, metallic=0.4, emission="#e0a943", emission_strength=0.6)

    root = empty("ArmoredGolemRoot", size=0.3)

    # Pelvis and belt
    box3("GolemPelvis", (0.78, 0.34, 0.52), (0, 0.98, 0), material=m_body, parent=root)
    box3("GolemBelt", (0.86, 0.11, 0.58), (0, 1.16, 0), material=m_accent, parent=root)
    box3("GolemBuckle", (0.2, 0.16, 0.1), (0, 1.16, 0.32), material=m_accent, parent=root)

    # Torso and chest core
    box3("GolemTorso", (1.06, 0.74, 0.68), (0, 1.58, 0), material=m_body, parent=root)
    box3("GolemCollar", (0.92, 0.18, 0.62), (0, 1.98, 0), material=m_body, parent=root)
    box3("GolemChestFrame", (0.44, 0.44, 0.08), (0, 1.62, 0.34), material=m_body, parent=root)
    sphere3("GolemCore", 0.15, (0, 1.62, 0.37), scale=(1.0, 1.0, 0.55), material=m_accent, parent=root, subdiv=1)
    # Back rune vents
    for sx, sname in ((-1, "L"), (1, "R")):
        box3(f"GolemVent{sname}", (0.07, 0.42, 0.06), (sx * 0.22, 1.6, -0.35), material=m_accent, parent=root)

    # Head with glowing visor and horns
    box3("GolemHead", (0.42, 0.36, 0.42), (0, 2.24, 0.04), material=m_body, parent=root)
    box3("GolemVisor", (0.3, 0.075, 0.06), (0, 2.26, 0.25), material=m_accent, parent=root)
    for sx, sname in ((-1, "L"), (1, "R")):
        cone3(f"GolemHorn{sname}", 0.10, 0.40, segments=5, pos=(sx * 0.22, 2.52, 0.0), rot=(0, 0, sx * -28), material=m_accent, parent=root)

    # Heavy pauldrons with spikes
    for sx, sname in ((-1, "L"), (1, "R")):
        sphere3(f"GolemPauldron{sname}", 0.37, (sx * 0.74, 1.90, 0), scale=(1.12, 0.86, 1.0), material=m_body, parent=root, subdiv=2)
        cone3(f"GolemPauldronSpike{sname}", 0.11, 0.38, segments=5, pos=(sx * 0.86, 2.20, 0), rot=(0, 0, sx * -18), material=m_accent, parent=root)

    # Arms with massive fists
    for sx, sname in ((-1, "L"), (1, "R")):
        segment3(f"GolemUpperArm{sname}", (sx * 0.76, 1.78, 0), (sx * 0.90, 1.32, 0.06), 0.18, 0.20, segments=6, material=m_body, parent=root)
        box3(f"GolemFist{sname}", (0.42, 0.56, 0.46), (sx * 0.92, 1.02, 0.10), material=m_body, parent=root)
        box3(f"GolemKnuckle{sname}", (0.46, 0.14, 0.48), (sx * 0.92, 0.70, 0.12), material=m_accent, parent=root)

    # Legs with gold knee guards and wide feet
    for sx, sname in ((-1, "L"), (1, "R")):
        box3(f"GolemThigh{sname}", (0.35, 0.50, 0.40), (sx * 0.27, 0.68, 0), material=m_body, parent=root)
        box3(f"GolemShin{sname}", (0.37, 0.44, 0.44), (sx * 0.27, 0.28, 0.02), material=m_body, parent=root)
        sphere3(f"GolemKnee{sname}", 0.135, (sx * 0.27, 0.50, 0.22), scale=(1.0, 1.0, 0.6), material=m_accent, parent=root, subdiv=1)
        box3(f"GolemFoot{sname}", (0.44, 0.14, 0.58), (sx * 0.27, 0.07, 0.08), material=m_body, parent=root)

    # Floating gold rune shards orbiting the shoulders
    for i, (x, y, z, r) in enumerate((
        (-0.62, 2.42, 0.12, 0.085),
        (0.64, 2.34, 0.18, 0.075),
        (0.02, 2.62, -0.24, 0.07),
    )):
        sphere3(f"GolemShard{i}", r, (x, y, z), scale=(0.7, 1.4, 0.7), material=m_accent, parent=root, subdiv=0)

    ak.bpy.context.view_layer.update()
    return root


MONSTERS = [
    ("hac_lang", build_hac_lang),
    ("linh_ho", build_linh_ho),
    ("son_xa", build_son_xa),
    ("moc_tinh_linh", build_moc_tinh_linh),
    ("thiet_giap_yeu", build_thiet_giap_yeu),
]

results = {}
for monster_id, builder in MONSTERS:
    ak.reset_scene()
    root = builder()
    glb_path = os.path.join(OUT_DIR, f"{monster_id}.glb")
    res = ak.finish(
        glb_path,
        objects=[root],
        animations=False,
        preview_dir=PREVIEW_DIR,
        prefix=monster_id,
        previews=("front_iso", "back_iso", "side"),
        extra={"monsterId": monster_id},
    )
    results[monster_id] = res

print("EARLY_MONSTERS_DONE=" + ",".join(sorted(results.keys())))
