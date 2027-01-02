#!/usr/bin/env python3
"""
Build shadow werewolf hac_lang model with armature and NLA animations.
Exports to public/assets/models/monsters/hac_lang.glb.

- m_body (dark gray/black, roughness 0.85) -> hitFlashMaterials[0] 
  turns white on hit then back to black (#2d3138)
- m_accent (red emission, roughness 0.4) -> hitFlashMaterials[1] 
  turns white on hit then back to accentColor (#9d2b2b) = red glowing eyes/scars
- Quadruped armature via ak.build_armature with NLA clips: Idle, Walk, Attack, Spell
- Animation durations tuned to MonsterEntity timers (attackAnimTimer=0.42s, etc.)
"""

import os
import sys
import math

AK_DIR = os.path.join(os.getcwd(), "scripts", "blender")
if AK_DIR not in sys.path:
    sys.path.insert(0, AK_DIR)

import bpy
import asset_kit as ak
from asset_kit import (  # noqa: E402
    mat, empty, build_armature, bind_rigid, export_glb,
)

# ────────────────────────────────────────────────────────────────────────────────
# Paths
# ────────────────────────────────────────────────────────────────────────────────
OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models", "monsters"))
PREVIEW_DIR = os.path.abspath(os.path.join("tmp", "monster_previews"))
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ────────────────────────────────────────────────────────────────────────────────
# Materials
#    m_body  (index 0) → hitFlashMaterials[0]  → flash white → back to black
#    m_accent (index 1) → hitFlashMaterials[1] → flash white → back to #9d2b2b (red)
#    All other meshes reuse one of these two or have distinct later materials.
# ────────────────────────────────────────────────────────────────────────────────
m_body = ak.mat("HacLang_Body", "#2d3138", roughness=0.85)   # dark fur
m_accent = ak.mat("HacLang_Accent", "#9d2b2b", roughness=0.4,  # red eyes/scars
                  emission="#9d2b2b", emission_strength=2.0)

# ────────────────────────────────────────────────────────────────────────────────
# Armature bone specs — Three.js coords (x right, y up, z forward)
# The builder internally applies from_three(x,y,z) → (x, -z, y) for Blender.
# Bones are named exactly as the game expects for ak.bind_rigid look‑ups.
# ────────────────────────────────────────────────────────────────────────────────
bones_spec = [
  # Root — base of the skeleton; y=0 plane is ground contact
  {"name": "Root", "head": (0.0, 0.0, 0.0), "tail": (0.0, 1.0, 0.0), "parent": None},

  # Core spine chain
  {"name": "Pelvis",    "head": (0.0, 0.8, 0.0), "tail": (0.0, 1.2, 0.2), "parent": "Root"},
  {"name": "Spine",     "head": (0.0, 1.2, 0.2), "tail": (0.0, 1.6, 0.4), "parent": "Pelvis"},
  {"name": "Chest",     "head": (0.0, 1.6, 0.4), "tail": (0.0, 1.8, 0.6), "parent": "Spine"},

  # Neck / Head / Jaw
  {"name": "Neck",      "head": (0.0, 1.8, 0.6), "tail": (0.0, 2.0, 0.8), "parent": "Chest"},
  {"name": "Head",      "head": (0.0, 2.0, 0.8), "tail": (0.0, 2.3, 1.2), "parent": "Neck"},
  {"name": "Jaw",       "head": (0.0, 1.9, 0.9), "tail": (0.0, 2.1, 1.0), "parent": "Head"},  # drops down when opening

  # Ears (tilted back slightly)
  {"name": "Ear_L",     "head": (0.15, 2.2, 0.9), "tail": (0.15, 2.5, 1.2), "parent": "Head", "roll_dir": (0.0, 1.0, 0.0)},
  {"name": "Ear_R",     "head": (-0.15, 2.2, 0.9), "tail": (-0.15, 2.5, 1.2), "parent": "Head", "roll_dir": (0.0, 1.0, 0.0)},

  # Tail — two segments sweeping back (-Z direction)
  {"name": "Tail_1",    "head": (0.1, 1.5, -0.3), "tail": (0.2, 1.2, -0.8), "parent": "Spine", "roll_dir": (0.0, 0.0, -1.0)},
  {"name": "Tail_2",    "head": (0.2, 1.2, -0.8), "tail": (0.3, 0.9, -1.2), "parent": "Tail_1", "roll_dir": (0.0, 0.0, -1.0)},

  # ── Hind legs (back) ──
  {"name": "UpperLeg_LH", "head": (-0.35, 0.3, 0.15), "tail": (-0.35, -0.15, 0.15), "parent": "Pelvis"},
  {"name": "UpperLeg_RH", "head": (0.35, 0.3, 0.15),  "tail": (0.35, -0.15, 0.15),  "parent": "Pelvis"},
  {"name": "LowerLeg_LH", "head": (-0.35, -0.15, 0.13), "tail": (-0.35, -0.55, 0.13), "parent": "UpperLeg_LH"},
  {"name": "LowerLeg_RH", "head": (0.35, -0.15, 0.13),  "tail": (0.35, -0.55, 0.13),  "parent": "UpperLeg_RH"},
  {"name": "Paw_LH",      "head": (-0.35, -0.55, 0.13), "tail": (-0.35, -0.70, 0.05), "parent": "LowerLeg_LH"},
  {"name": "Paw_RH",      "head": (0.35, -0.55, 0.13),  "tail": (0.35, -0.70, 0.05),  "parent": "LowerLeg_RH"},

  # ── Front legs ──
  {"name": "UpperLeg_LF", "head": (-0.35, 0.3, -0.15), "tail": (-0.35, -0.15, -0.15), "parent": "Pelvis"},
  {"name": "UpperLeg_RF", "head": (0.35, 0.3, -0.15),  "tail": (0.35, -0.15, -0.15),  "parent": "Pelvis"},
  {"name": "LowerLeg_LF", "head": (-0.35, -0.15, -0.13), "tail": (-0.35, -0.55, -0.13), "parent": "UpperLeg_LF"},
  {"name": "LowerLeg_RF", "head": (0.35, -0.15, -0.13),  "tail": (0.35, -0.55, -0.13),  "parent": "UpperLeg_RF"},
  {"name": "Paw_LF",      "head": (-0.35, -0.55, -0.13), "tail": (-0.35, -0.70, -0.05), "parent": "LowerLeg_LF"},
  {"name": "Paw_RF",      "head": (0.35, -0.55, -0.13),  "tail": (0.35, -0.70, -0.05),  "parent": "LowerLeg_RF"},
]

# ────────────────────────────────────────────────────────────────────────────────
# Build armature
# ────────────────────────────────────────────────────────────────────────────────
ak.reset_scene()
arm = build_armature("HacLang_Monster", bones_spec)

# ────────────────────────────────────────────────────────────────────────────────
# Create meshes and bind to armature bones via bind_rigid
#    — Body / head / snout     → m_body  (will be hitFlashMaterials[0])
#    — Eyes / ear interiors    → m_accent (will be hitFlashMaterials[1])
#    — Legs / paws / tail      → m_body
#    — Scar / pattern meshes   → m_accent for visual detail
# ────────────────────────────────────────────────────────────────────────────────

# ---- Body torso (main trunk, binds to Spine) ----
torso = ak.sphere3("HacLang_Torso", 0.38, (0.0, 0.6, 0.0),
                   scale=(0.9, 1.1, 1.4), material=m_body, parent=arm, subdiv=2)
torso = bind_rigid(torso, arm, "Spine")

# ---- Head (binds to Head bone) ----
head = ak.sphere3("HacLang_Head", 0.23, (0.0, 1.1, 0.0),
                  scale=(0.95, 0.95, 1.0), material=m_body, parent=arm, subdiv=2)
head = bind_rigid(head, arm, "Head")

# ---- Snout / muzzle (extends forward +Z) ----
snout = ak.cone3("HacLang_Snout", 0.07, 0.25, segments=6,
                 pos=(0.0, 0.8, 0.4), axis="z", material=m_body, parent=arm)
snout = bind_rigid(snout, arm, "Jaw")  # jaw bone drives snout motion during attack

# ---- Eyes — use m_accent so they become hitFlashMaterials[1] ----
# Left eye
left_eye = ak.sphere3("HacLang_Eye_L", 0.042, (0.12, 1.35, 0.15),
                      material=m_accent, parent=arm, subdiv=1)
left_eye = bind_rigid(left_eye, arm, "Head")

# Right eye
right_eye = ak.sphere3("HacLang_Eye_R", 0.042, (-0.12, 1.35, 0.15),
                        material=m_accent, parent=arm, subdiv=1)
right_eye = bind_rigid(right_eye, arm, "Head")

# ---- Ear interiors (red inside) ----
ear_in_L = ak.sphere3("HacLang_EarInner_L", 0.045, (0.2, 2.3, 1.0),
                      material=m_accent, parent=arm, subdiv=1)
ear_in_L = bind_rigid(ear_in_L, arm, "Ear_L")
ear_in_R = ak.sphere3("HacLang_EarInner_R", 0.045, (-0.2, 2.3, 1.0),
                      material=m_accent, parent=arm, subdiv=1)
ear_in_R = bind_rigid(ear_in_R, arm, "Ear_R")

# ---- Nose ----
nose = ak.sphere3("HacLang_Nose", 0.03, (0.0, 1.0, 0.8),
                  material=m_body, parent=arm, subdiv=1)
bind_rigid(nose, arm, "Head")

# ---- Leg meshes (all m_body = hitFlashMaterials[0]) ----
# Hind legs
for side in ["L", "R"]:
    # Upper thigh
    thigh = ak.cyl3(f"HacLang_UpperLeg_{side}_Hind",
                    r_bottom=0.13, r_top=0.11, height=0.55,
                    pos=(0.0, 0.3, 0.0 if side == "L" else 0.0),
                    material=m_body, parent=arm)
    thigh = bind_rigid(thigh, arm, f"UpperLeg_{side}_Hind")

    # Lower leg / shin
    shin = ak.cyl3(f"HacLang_LowerLeg_{side}_Hind",
                   r_bottom=0.08, r_top=0.07, height=0.45,
                   pos=(0.0, -0.35, 0.0), material=m_body, parent=arm)
    shin = bind_rigid(shin, arm, f"LowerLeg_{side}_Hind")

    # Paw
    paw = ak.sphere3(f"HacLang_Paw_{side}_Hind", 0.09, (0.0, -0.75, 0.0),
                     scale=(1.2, 1.4, 1.2), material=m_body, parent=arm, subdiv=2)
    bind_rigid(paw, arm, f"Paw_{side}_Hind")

# Front legs
for side in ["L", "R"]:
    thigh = ak.cyl3(f"HacLang_UpperLeg_{side}_Front",
                    r_bottom=0.13, r_top=0.11, height=0.55,
                    pos=(0.0, 0.3, 0.0), material=m_body, parent=arm)
    thigh = bind_rigid(thigh, arm, f"UpperLeg_{side}_Front")

    shin = ak.cyl3(f"HacLang_LowerLeg_{side}_Front",
                   r_bottom=0.08, r_top=0.07, height=0.45,
                   pos=(0.0, -0.35, 0.0), material=m_body, parent=arm)
    shin = bind_rigid(shin, arm, f"LowerLeg_{side}_Front")

    paw = ak.sphere3(f"HacLang_Paw_{side}_Front", 0.09, (0.0, -0.75, 0.0),
                     scale=(1.2, 1.4, 1.2), material=m_body, parent=arm, subdiv=2)
    bind_rigid(paw, arm, f"Paw_{side}_Front")

# ---- Tail mesh (cylinder strip, m_body) ----
tail_mesh = ak.segment3("HacLang_TailMesh",
                        (0.05, 1.0, -0.3), (0.15, 0.5, -0.8),
                        0.08, 0.05, segments=6, material=m_body, parent=arm)
bind_rigid(tail_mesh, arm, "Tail_1")

# ---- Visual detail: back stripe & shoulder scars (m_accent) ----
ak.segment3("HacLang_BackStripe",
            (0.05, 1.5, 0.2), (0.05, 1.8, -0.2),
            0.06, 0.04, segments=4, material=m_accent, parent=arm)

ak.sphere3("HacLang_ShoulderMark_L", 0.08, (-0.4, 1.4, 0.1),
           material=m_accent, parent=arm, subdiv=1)
ak.sphere3("HacLang_ShoulderMark_R", 0.08, (0.4, 1.4, 0.1),
           material=m_accent, parent=arm, subdiv=1)

# Ensure viewport update so bone heads/tail positions are valid
bpy.context.view_layer.update()

# ────────────────────────────────────────────────────────────────────────────────
# NLA Animation clips
#    — All durations are tuned to MonsterEntity timers:
#        attackAnimTimer = 0.42 s  (Attack clip must be ≤ 0.42s, crossfade 0.15s)
#        spellAnimTimer can be 0.6 s for normal melee (not used for tier='normal')
#        walk stride ~0.64–0.8 s loop
#        idle loop ~2.4 s
#    — Clip names: Idle, Walk, Attack, Spell  (capitalised; ModelRegistry
#      .createMixerForInstance lower‑cases them → 'idle', 'walk', 'attack', 'spell')
# ────────────────────────────────────────────────────────────────────────────────

# Helper: set keyframe on a bone property at given frame
def set_kf(obj, data_path, value, frame):
    obj.keyframe_insert(data_path, frame=frame)
    # get the fcurve and set the value at that frame (simpler: just insert, Blender records the current)
    # Actually keyframe_insert records the current value at that frame.
    # We need to set the property first, then insert.

def kf(prop_path, bone, value, frame):
    """Set a keyframe on bone.prop at frame."""
    bone[prop_path] = value
    bone.keyframe_insert(prop_path, frame=frame)

FPS = 30
FRAME_IDLE_END = int(2.4 * FPS) + 1   # ~73 frames → loop ~2.4s
FRAME_WALK_END   = int(0.72 * FPS) + 1   # ~22 frames → loop ~0.72s
FRAME_ATTACK_END = int(0.42 * FPS) + 1   # ~13 frames → 0.42s exactly
FRAME_SPELL_END  = int(0.60 * FPS) + 1   # ~18 frames → 0.6s

ARM = arm  # local shorthand

# -------------------------------------------------------
# --- Idle  (~2.4 s loop) ----
#    • Subtle chest breathing (spine vertical bob)
#    • Head slow nod (up/down, tiny yaw)
#    • Ear twitch (left/right alternate)
#    • Tail slow sway (sin wave)
#    • Jaw micro‑open/close
# -------------------------------------------------------
act_idle = bpy.data.actions.new("HacLang_Idle")
ARM.animation_data_create()
ARM.animation_data.action = act_idle
ARM.rotation_mode = 'QUATERNION'

# Work in edit-bone space keyed; NLA will drive the armature poses.
# We'll pose the armature pose bones (pose bones) via keyframes.

# Get pose bones for convenience
pb_spine = ARM.pose.bones.get("Spine")
pb_head = ARM.pose.bones.get("Head")
pb_jaw = ARM.pose.bones.get("Jaw")
pb_tail1 = ARM.pose.bones.get("Tail_1")
pb_earL = ARM.pose.bones.get("Ear_L")
pb_earR = ARM.pose.bones.get("Ear_R")

if pb_spine:
    # Chest breathing: subtle vertical bob (0.015 Blender units amplitude)
    for f in range(1, FRAME_IDLE_END + 1, FPS // 2):  # every ~0.5s
        t = math.sin(f * math.pi / (FRAME_IDLE_END / 2))  # half-cycle per 2.4s
        pb_spine.location = (0.0, 0.015 * t, 0.0)
        pb_spine.keyframe_insert("location", frame=f)
    # Also a subtle roll component (spine twist)
    for f in range(1, FRAME_IDLE_END + 1):
        t = 0.02 * math.sin(f * 2 * math.pi / FRAME_IDLE_END)
        pb_spine.rotation_euler = (0.0, 0.0, t)  # Z‑roll in Blender = XY‑twist in Three.js
        pb_spine.keyframe_insert("rotation_euler", frame=f)

if pb_head:
    # Head nod: tiny pitch + yaw over the loop
    for f in range(1, FRAME_IDLE_END + 1):
        pitch = 0.02 * math.sin(f * 2 * math.pi / FRAME_IDLE_END)     # nod up/down
        yaw   = 0.01 * math.sin(f * math.pi / (FRAME_IDLE_END / 2))   # slight turn left/right
        pb_head.rotation_euler = (pitch, yaw, 0.0)
        pb_head.keyframe_insert("rotation_euler", frame=f)

if pb_jaw:
    # Jaw micro‑open/close (breathing rhythm)
    for f in range(1, FRAME_IDLE_END + 1, FPS // 2):
        t = 0.01 * math.sin(f * math.pi / (FRAME_IDLE_END / 2))
        pb_jaw.rotation_euler = (t, 0.0, 0.0)
        pb_jaw.keyframe_insert("rotation_euler", frame=f)

if pb_tail1:
    # Tail sway: slow sin wave
    for f in range(1, FRAME_IDLE_END + 1):
        t = 0.3 * math.sin(f * 2 * math.pi / FRAME_IDLE_END)  # 0.3 rad amplitude
        pb_tail1.rotation_euler = (0.0, 0.0, t)  # Z‑rotation = XY‑sway in Three.js
        pb_tail1.keyframe_insert("rotation_euler", frame=f)

if pb_earL:
    # Left ear subtle twitch
    for f in range(1, FRAME_IDLE_END + 1, FPS // 2):
        t = 0.05 * math.sin(f * math.pi / (FRAME_IDLE_END / 2))
        pb_earL.rotation_euler = (0.0, 0.0, t)  # rotate around Z (XY in three)
        pb_earL.keyframe_insert("rotation_euler", frame=f)

if pb_earR:
    # Right ear subtle twitch (phase-shifted)
    for f in range(1, FRAME_IDLE_END + 1, FPS // 2):
        t = 0.05 * math.sin(f * math.pi / (FRAME_IDLE_END / 2) + math.pi)
        pb_earR.rotation_euler = (0.0, 0.0, t)
        pb_earR.keyframe_insert("rotation_euler", frame=f)

# --- NLA track for Idle ---
nla_idle = ARM.animation_data.nla_tracks.new()
nla_idle.name = "Idle"
st = nla_idle.strips.new("HacLang_Idle", 1, act_idle)
st.frame_start = 1
st.frame_end = FRAME_IDLE_END  # end frame; action's loop handles repetition
st.action = act_idle

# -------------------------------------------------------
# --- Walk (~0.72 s loop) ----
#    • Diagonal trot: FL+BR step together, FR+BL step together
#    • Leg lift + pad plant, body nod, head follow, tail sway
#    • Loop seamles
# -------------------------------------------------------
act_walk = bpy.data.actions.new("HacLang_Walk")
ARM.animation_data_create()
ARM.animation_data.action = act_walk
ARM.rotation_mode = 'QUATERNION'

pb_uplh = ARM.pose.bones.get("UpperLeg_LH")
pb_lowlh = ARM.pose.bones.get("LowerLeg_LH")
pb_uprfh = ARM.pose.bones.get("UpperLeg_RF")
pb_lowlfrh = ARM.pose.bones.get("LowerLeg_RF")
pb_pawlh = ARM.pose.bones.get("Paw_LH")
pb_pawrf = ARM.pose.bones.get("Paw_RF")

# Walk keyframes: 3 main poses per stride cycle
# Pose 1: stance (feet planted)
# Pose 2: mid‑stride (hind legs raised, front legs planted — or vice‑versa for diagonal)
# Pose 3: other diagonal stance

if pb_uplh and pb_lowlh and pb_uprfh and pb_lowlfrh and pb_pawlh and pb_pawrf:
    # We'll create a simple trot cycle across FRAME_WALK_END frames
    # Frame 1: Hind legs planted, front legs planted (rest)
    # Frame ~11 (halfway): Hind legs lifted/back, front planted
    # Frame ~22 (end): back to rest

    # For a diagonal trot: FL+BR move together, FR+BL move together
    # Let's key the hind legs specifically to get the walking motion
    # and the front legs will follow a similar but offset pattern

    # Hind left: cycle between planted (y=0) and raised (y=0.2)
    for f in range(1, FRAME_WALK_END + 1):
        # Sin wave: at frames 1 and 22 → 0 (planted), at frame 11 → 0.2 (raised)
        t = 0.2 * math.sin(f * math.pi)  # sin(π) = 0, sin(2π) = 0, but we want mid = peak
        # Better: use a triangle/remap. Let's just do simple sin from 0→0.2→0
        # Actually sin(f * π / 11) from f=1→11 goes 0→π → sin goes 0→0 via 1.0 at π/2
        # Let's simplify: set keyframes at 3 specific frames
        pass

    # Set 3 key poses for the hind legs
    # Pose 1 (frame 1): planted
    if pb_lowlh:
        pb_lowlh.location = (0.0, 0.0, 0.0)
        pb_lowlh.keyframe_insert("location", frame=1)
        pb_lowlh.rotation_euler = (0.0, 0.0, 0.0)
        pb_lowlh.keyframe_insert("rotation_euler", frame=1)
    # Pose 2 (frame ~11): raised
    if pb_lowlh:
        pb_lowlh.location = (0.0, 0.2, 0.0)
        pb_lowlh.keyframe_insert("location", frame=11)
        pb_lowlh.rotation_euler = (0.1, 0.0, 0.0)
        pb_lowlh.keyframe_insert("rotation_euler", frame=11)
    # Pose 3 (frame 22): back to planted
    if pb_lowlh:
        pb_lowlh.location = (0.0, 0.0, 0.0)
        pb_lowlh.keyframe_insert("location", frame=22)
        pb_lowlh.rotation_euler = (0.0, 0.0, 0.0)
        pb_lowlh.keyframe_insert("rotation_euler", frame=22)

    # Hind right: opposite phase (when LH is raised, RH is planted, and vice‑versa)
    if pb_lowlfrh:
        # frame 1: planted
        pb_lowlfrh.location = (0.0, 0.0, 0.0)
        pb_lowlfrh.keyframe_insert("location", frame=1)
        pb_lowlfrh.rotation_euler = (0.0, 0.0, 0.0)
        pb_lowlfrh.keyframe_insert("rotation_euler", frame=1)
        # frame 11: raised
        pb_lowlfrh.location = (0.0, 0.2, 0.0)
        pb_lowlfrh.keyframe_insert("location", frame=11)
        pb_lowlfrh.rotation_euler = (-0.1, 0.0, 0.0)
        pb_lowlfrh.keyframe_insert("rotation_euler", frame=11)
        # frame 22: planted
        pb_lowlfrh.location = (0.0, 0.0, 0.0)
        pb_lowlfrh.keyframe_insert("location", frame=22)
        pb_lowlfrh.rotation_euler = (0.0, 0.0, 0.0)
        pb_lowlfrh.keyframe_insert("rotation_euler", frame=22)

    # Front legs: diagonal trot offset - left front (LH pattern) and right front
    # For diagonal trot: FL+BR step together, FR+BL step together
    # Right front follows same pattern as left front (offset by 1 frame)
    if pb_lowlfrh:
        for f in [1, 12, 22]:
            pb_lowlfrh.location = (0.0, 0.0, 0.0) if f in (1, 22) else (0.0, 0.2, 0.0)
            pb_lowlfrh.keyframe_insert("location", frame=f)

    # Head/neck nod during walk
    if pb_head:
        for f in range(1, FRAME_WALK_END + 1):
            # Small forward/up nod correlated with stride
            progress = (f - 1) / max(FRAME_WALK_END - 1, 1)
            nod = 0.02 * math.sin(progress * 2 * math.pi)  # gentle pitch
            pb_head.rotation_euler = (nod, 0.0, 0.0)
            pb_head.keyframe_insert("rotation_euler", frame=f)

    # Tail sway during walk
    if pb_tail1:
        for f in range(1, FRAME_WALK_END + 1):
            t = 0.2 * math.sin((f - 1) * 2 * math.pi / FRAME_WALK_END)
            pb_tail1.rotation_euler = (0.0, 0.0, t)
            pb_tail1.keyframe_insert("rotation_euler", frame=f)

# NLA track for Walk
nla_walk = ARM.animation_data.nla_tracks.new()
nla_walk.name = "Walk"
st_w = nla_walk.strips.new("HacLang_Walk", 1, act_walk)
st_w.frame_start = 1
st_w.frame_end = FRAME_WALK_END
st_w.action = act_walk

# -------------------------------------------------------
# --- Attack (~0.42 s) — one‑shot, NOT a loop ---
#    • Frame 1: rest pose (body coiled, jaws closed)
#    • Frame ~7: lunge forward (+Z), jaw snap open, fore‑paws grasp
#    • Frame ~13 (0.42 s): snap back to rest — THIS IS CRITICAL:
#      the action must end at the rest pose because the game uses
#      LoopRepeat and will cross‑fade after 0.42 s (attackAnimTimer).
#    • No lasting translate — root must stay at (0,0,0) world.
# -------------------------------------------------------
act_attack = bpy.data.actions.new("HacLang_Attack")
ARM.animation_data_create()
ARM.animation_data.action = act_attack
ARM.rotation_mode = 'QUATERNION'

pb_spine = ARM.pose.bones.get("Spine")
pb_head = ARM.pose.bones.get("Head")
pb_jaw = ARM.pose.bones.get("Jaw")
pb_uplh = ARM.pose.bones.get("UpperLeg_LH")
pb_lowlh = ARM.pose.bones.get("LowerLeg_LH")
pb_uprfh = ARM.pose.bones.get("UpperLeg_RF")
pb_lowlfrh = ARM.pose.bones.get("LowerLeg_RF")

if pb_spine:
    # Coil: spine compresses forward on frame 1, then snaps back
    # Frame 1: slightly compressed (z‑translate -0.05 in Three.js = +Z forward)
    # Actually, we'll use rotation rather than translation to keep root stationary.
    # Coil: spine bends forward (negative X rotation in Blender = forward lean)
    for f in [1, FRAME_ATTACK_END]:
        if f == 1:
            pb_spine.rotation_euler = (-0.3, 0.0, 0.0)  # coil forward
        else:
            pb_spine.rotation_euler = (0.0, 0.0, 0.0)   # rest
        pb_spine.keyframe_insert("rotation_euler", frame=f)

if pb_head:
    # Lunge: head thrust forward + upward, then snap back
    # Frame 1: neutral
    # Frame ~7: thrust forward (negative pitch in Blender = look down? Actually pitch rotation_euler X)
    # Let's use: frame 1 neutral, frame 7 thrust forward = rotate -X (look down in Blender = look forward in Three.js when head is oriented +Z)
    # Actually, head orientation: in Three.js, +Z is forward. The head bone's local Z should point forward.
    # A forward lean = rotate around X axis negative (in Blender). Let me just set keyframes.
    for f in [1, 7, FRAME_ATTACK_END]:
        if f == 1:
            pb_head.rotation_euler = (0.0, 0.0, 0.0)  # neutral
        elif f == 7:
            pb_head.rotation_euler = (-0.4, 0.0, 0.0)  # lunge forward/down
        else:  # FRAME_ATTACK_END
            pb_head.rotation_euler = (0.0, 0.0, 0.0)   # back to rest
        pb_head.keyframe_insert("rotation_euler", frame=f)

if pb_jaw:
    # Jaw snap open at mid‑lunge, then shut
    # Frame 1: closed (0 rotation)
    # Frame 7: fully open (~0.2 rad ≈ 11°)
    # Frame 13 (0.42s): closed again
    for f in [1, 7, FRAME_ATTACK_END]:
        if f == 1 or f == FRAME_ATTACK_END:
            pb_jaw.rotation_euler = (0.0, 0.0, 0.0)  # closed
        elif f == 7:
            pb_jaw.rotation_euler = (0.2, 0.0, 0.0)  # open
        pb_jaw.keyframe_insert("rotation_euler", frame=f)

# Hind legs: coil then snap back (same pattern as spine)
if pb_uplh:
    for f in [1, FRAME_ATTACK_END]:
        if f == 1:
            pb_uplh.rotation_euler = (0.15, 0.0, 0.0)  # coil
        else:
            pb_uplh.rotation_euler = (0.0, 0.0, 0.0)
        pb_uplh.keyframe_insert("rotation_euler", frame=f)
if pb_lowlh:
    for f in [1, FRAME_ATTACK_END]:
        if f == 1:
            pb_lowlh.location = (0.0, 0.05, 0.0)  # raise slightly
            pb_lowlh.keyframe_insert("location", frame=f)
        else:
            pb_lowlh.location = (0.0, 0.0, 0.0)
            pb_lowlh.keyframe_insert("location", frame=f)
if pb_uprfh:
    for f in [1, FRAME_ATTACK_END]:
        if f == 1:
            pb_uprfh.rotation_euler = (0.15, 0.0, 0.0)  # coil
        else:
            pb_uprfh.rotation_euler = (0.0, 0.0, 0.0)
        pb_uprfh.keyframe_insert("rotation_euler", frame=f)
if pb_lowlfrh:
    for f in [1, FRAME_ATTACK_END]:
        if f == 1:
            pb_lowlfrh.location = (0.0, 0.05, 0.0)
            pb_lowlfrh.keyframe_insert("location", frame=f)
        else:
            pb_lowlfrh.location = (0.0, 0.0, 0.0)
            pb_lowlfrh.keyframe_insert("location", frame=f)

# NLA track for Attack
nla_attack = ARM.animation_data.nla_tracks.new()
nla_attack.name = "Attack"
st_a = nla_attack.strips.new("HacLang_Attack", 1, act_attack)
st_a.frame_start = 1
st_a.frame_end = FRAME_ATTACK_END
st_a.action = act_attack
# Crucial: the action ends at rest pose, so LoopRepeat from frame 1 will seamlessly repeat
# but we want ONE SHOT behavior. The game handles this via attackAnimTimer → crossfade after 0.42s.
# We set the action to have no explicit loop modifier; the GLB exporter default is LoopRepeat.

# -------------------------------------------------------
# --- Spell (~0.6 s) — one‑shot, for elite/boss ---
#    • Frame 1: head lowered, body relaxed
#    • Frame ~9: head raised to sky, body arches back
#    • Frame ~18 (0.6 s): head lowers, body returns to rest
#    • Visual effect: a brief "power beam" direction along +Z (handled by emissive flash later)
# -------------------------------------------------------
act_spell = bpy.data.actions.new("HacLang_Spell")
ARM.animation_data_create()
ARM.animation_data.action = act_spell
ARM.rotation_mode = 'QUATERNION'

if pb_spine:
    # Body arches during spell, returns to rest
    for f in [1, 9, FRAME_SPELL_END]:
        if f == 1:
            pb_spine.rotation_euler = (0.0, 0.0, 0.0)
        elif f == 9:
            pb_spine.rotation_euler = (0.2, 0.0, -0.1)  # arch back, slight bend
        else:
            pb_spine.rotation_euler = (0.0, 0.0, 0.0)
        pb_spine.keyframe_insert("rotation_euler", frame=f)

if pb_head:
    # Head raise then lower
    for f in [1, 9, FRAME_SPELL_END]:
        if f == 1:
            pb_head.rotation_euler = (0.0, 0.0, 0.0)  # look forward
        elif f == 9:
            pb_head.rotation_euler = (0.5, 0.0, 0.0)  # raise/look up (negative pitch in Blender = look up when +Z forward)
        else:
            pb_head.rotation_euler = (0.0, 0.0, 0.0)
        pb_head.keyframe_insert("rotation_euler", frame=f)

if pb_jaw:
    # Slight open at peak, then close
    for f in [1, 9, FRAME_SPELL_END]:
        if f == 1 or f == FRAME_SPELL_END:
            pb_jaw.rotation_euler = (0.0, 0.0, 0.0)
        elif f == 9:
            pb_jaw.rotation_euler = (0.1, 0.0, 0.0)
        pb_jaw.keyframe_insert("rotation_euler", frame=f)

# NLA track for Spell
nla_spell = ARM.animation_data.nla_tracks.new()
nla_spell.name = "Spell"
st_s = nla_spell.strips.new("HacLang_Spell", 1, act_spell)
st_s.frame_start = 1
st_s.frame_end = FRAME_SPELL_END
st_s.action = act_spell

# ────────────────────────────────────────────────────────────────────────────────
# Final steps
# ────────────────────────────────────────────────────────────────────────────────
# Reset pose to rest (frame 1) so the GLB exports from T-pose / bind pose
ARM.animation_data.action = None

# Update view layer
bpy.context.view_layer.update()

# Export GLB -------------------------------------------------------
# The first 2 unique MeshStandardMaterials encountered in glb.traverse() will become
# hitFlashMaterials[0] (m_body, dark → flash white → back to black) and
# hitFlashMaterials[1] (m_accent, red emission → flash white → back to #9d2b2b).
# All other meshes use m_body or m_accent; they will appear after index 2 in traversal
# or share UUIDs with the first two, so they don't hijack the hit-flash slots.

glb_path = os.path.join(OUT_DIR, "hac_lang.glb")
res = export_glb(
    glb_path,
    objects=[ARM],          # export the armature + all bound meshes
    animations=True,        # export NLA tracks as glTF animation clips
    apply_modifiers=False,
    # FPS is embedded in the action strips; glTF export reads the action's frame range.
    # At 30 fps: Idle ~2.4s (~72 frames), Walk ~0.72s (~22 frames),
    # Attack ~0.42s (~13 frames), Spell ~0.6s (~18 frames).
)

anim_names = [a.name for a in res.get("animations", []) if a]
print(f"[build_hac_lang_shadow] Exported GLB: {res['path']}")
print(f"[build_hac_lang_shadow] Animation clips: {anim_names}")

# ────────────────────────────────────────────────────────────────────────────────
# Render quick preview (optional, for manual QA)
# ────────────────────────────────────────────────────────────────────────────────
# Uncomment if you want to preview:
# ak.render_previews(
#     arm_object=ARM,
#     engine="CYCLES",
#     resolution=(800, 800),
#     out_path=os.path.join(PREVIEW_DIR, "hac_lang_idle.png"),
# )

print("DONE — hac_lang shadow model built and exported.")