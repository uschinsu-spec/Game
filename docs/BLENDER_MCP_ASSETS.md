# Quy trình tạo asset 3D bằng Blender MCP (rust-blender-mcp) cho game

Tài liệu này được nạp tự động qua `opencode.json` (`instructions`). Khi người dùng yêu cầu bằng tiếng Việt (ví dụ: "vẽ kiếm hàn băng tier 3", "làm nhân vật nữ cầm đàn", "tạo quái sói lửa `hoa_diem_thu`", "làm thú cưỡi sư tử xanh"), agent **tự điều khiển Blender qua MCP**, xuất `.glb` vào đúng thư mục trong `public/assets/models/`, chạy đồng bộ manifest và kiểm tra. Game tự nạp GLB qua `ModelRegistry.preload()`; nếu thiếu file, file lỗi, hoặc thiếu xương bắt buộc thì game **tự động fallback sang model procedural** (không crash).

## 1. Thành phần đã cài và kiểm chứng

- `rust-blender-mcp` 0.8.0: `C:\Users\nguye\AppData\Local\rust-blender-mcp\bin\rust-blender-mcp.exe`
- Blender 5.2.2 LTS: `C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`
- MCP server `blender` trong `opencode.json`: `type: "local"`, `command: [<exe>, "serve"]`, `environment: { BLENDER_PATH, BMCP_EXEC: "full" }`.
- Toolkit Python dựng hình có sẵn: `scripts/blender/asset_kit.py` (đã kiểm chứng chạy thật trên Blender 5.2.2 và Three.js).
- Bridge CLI dự phòng: `scripts/blender-mcp-call.mjs`.

Lệnh kiểm tra nhanh (không mở Blender):

```bash
npm run blender:doctor   # kiểm tra binary, extension, bridge dll, blender.exe
```

## 2. Hai cách điều khiển Blender

### Cách A — Native MCP tools (ƯU TIÊN)

Trong Code Mode `execute`, dùng trực tiếp `tools.blender.*` (luôn `await` và truyền `instance: pid` cho mọi lời gọi thuộc instance đó):

```js
// 1. Mở instance headless riêng để không đụng phiên đang vẽ của user
const { pid } = await tools.blender.session({ action: "launch", headless: true });

try {
  await tools.blender.exec({
    instance: pid,
    timeout_s: 300,
    code: `
import sys, importlib
AK_DIR = r"C:\\Users\\nguye\\Desktop\\Game\\Game\\scripts\\blender"
if AK_DIR not in sys.path:
    sys.path.insert(0, AK_DIR)
import asset_kit as ak
importlib.reload(ak)
import bpy

ak.reset_scene()
arm, parts, sockets = ak.build_cultivator_player()
ak.add_player_animations(arm)
# Ket thuc code bang mot bieu thuc (khong phai dong gan bien) de tools.blender.exec tra gia tri ve:
ak.finish(r"C:\\Users\\nguye\\Desktop\\Game\\Game\\public\\assets\\models\\player\\player.glb", arm=arm, animations=True)
`,
  });
} finally {
  // Chỉ close instance do chính mình launch. Tuyệt đối không đóng Blender đang mở của user.
  await tools.blender.session({ action: "close", pid });
}
```

Quy tắc an toàn khi dùng native MCP:
- Nếu muốn tái sử dụng Blender đang chạy (`tools.blender.session({ action: "list" })` hoặc `session({ action: "use", pid })`), **không** `close` khi kết thúc nếu đó là instance của người dùng; trước khi sửa nhớ lưu bản sao nếu cần (`file({ action: "save_copy", ... })`), không `file({ action: "reset" })` khi đang có thay đổi chưa lưu của user.
- Nếu cần render preview thẩm mỹ bằng camera/ánh sáng sẵn có của MCP: `tools.blender.look` / `tools.blender.render`, nhưng cách nhanh và ổn định nhất là `ak.render_previews(...)` (tự tạo và dọn studio `Stage_*`).
- `export_glb` khi `objects=None` tự loại các object `Stage_*`, camera, light. Với asset tĩnh nên truyền rõ `objects=[root]` và `animations=False`.

### Cách B — Bridge CLI dự phòng (khi native MCP chưa kịp reload)

Viết file Python bằng tool `write` (UTF-8 **không BOM** — không dùng `Set-Content -Encoding UTF8` của PowerShell 5.1 vì nó chèn BOM; nếu lỡ có BOM thì `cleanCode()` trong bridge CLI tự strip), rồi chạy:

```powershell
node scripts/blender-mcp-call.mjs --exec full --py-file tmp/build_my_asset.py --sync
```

Các cờ hữu ích: `--no-launch` (bắt buộc đang có Blender mở), `--pid <pid>` (chọn instance cụ thể), `--py "<code>"`, `--sync` (chạy `sync-asset-manifest.mjs` sau khi thành công), `ping` (kiểm tra kết nối).

## 3. Quy ước trục tọa độ — BẮT BUỘC NHỚ

Game dùng Three.js; GLB exporter của Blender đã bật `export_yup=True`.

| Khái niệm | Three.js game space (đúng với game) | Blender space (nếu gọi API thô `bpy`) |
|---|---|---|
| Phải / Trái | `+X` là phía xương `Right*` (`RightShoulder` ở `x=+0.28`), `-X` là phía xương `Left*` (`LeftShoulder` ở `x=-0.28`) | `+X` / `-X` tương ứng |
| Lên / Xuống | `+Y` lên, mặt đất `y = 0` | `+Z` lên, mặt đất `z = 0` |
| Tới / Sau | `+Z` là **phía trước mặt nhân vật/quái**, `-Z` là sau lưng | `-Y` là phía trước, `+Y` là sau lưng |
| Góc xoay `rot` | Euler `'XYZ'`, **độ** (ví dụ `(0, 0, 45)`), `R = Rx @ Ry @ Rz` | `rotation_euler` radian (`math.radians`) |

Công thức đổi: `Three (x, y, z) -> Blender (x, -z, y)` (`ak.from_three`), ngược lại `ak.to_three(v_b)`.

**Quy tắc chọn hàm trong `asset_kit.py`:**
- Hàm có hậu tố **`3`** (`box3`, `cyl3`, `cone3`, `sphere3`, `torus3`, `segment3`) và `ak.bone_head_three`, `ak.export_glb`... nhận **tọa độ Three.js game space**. `rot` tính bằng **độ Three `'XYZ'`**.
  - `cyl3`/`cone3` mặc định `axis="y"` (trụ đứng dọc theo Y); `axis="z"` để trụ nằm hướng tới trước `+Z` (mũi giáo, mỏ chim, đĩa pháp bảo...).
  - `torus3` mặc định nằm ngang trên mặt phẳng **XZ** (lỗ xuyên qua trục Y); truyền `rot=(90, 0, 0)` để đứng thẳng đối diện `+Z`.
  - Khi truyền `parent=obj`: `pos` và `rot` là **local offset Three.js so với `parent`** (đúng cả khi `parent` có xoay, vì ma trận được chuyển bằng phép liên hợp `M_T2B`).
- Hàm thô không hậu tố `3` (`box`, `cyl`, `cone`, `sphere`, `torus`, `poly`, `empty(loc=...)`) nhận **tọa độ Blender** `(x, -z, y)` và `rot` **độ Blender** (riêng `sphere` không đổi `rot`).

## 4. API chính của `scripts/blender/asset_kit.py`

### Template dựng sẵn (đã test E2E pass trong game)

| Hàm | Trả về | Dùng cho | Ghi chú |
|---|---|---|---|
| `ak.build_cultivator_player(palette=None, name="HeroArmature", with_default_weapon=True)` | `(arm, parts, sockets)` | Nhân vật chính | 26 xương, 8 `Socket_*`, `bodyRegion`, `halo`, `DefaultWeaponMesh` |
| `ak.add_player_animations(arm)` | `list[str]` 14 tên clip | Gắn 14 NLA track cho player | Gọi sau khi dựng/tùy biến xong lưới |
| `ak.build_equipment_piece(kind, tier=1, color=None, accent=None)` | `(root, meshes)` | `kind` ∈ `weapon, helmet, armor, boots, necklace, ring, artifact` | Đúng origin cho socket/bone tương ứng |
| `ak.build_crane_mount(palette=None)` | `(root, seat)` | Thú cưỡi hạc/hạc lửa/rồng nhỏ... | Có `RideSeat`, `wing_left/right`, `spin_ring` |
| `ak.build_spirit_fox(palette=None, with_wings=True)` | `root` | Thần thú cáo linh / chim thần / hồ ly | Quay `+Z`, có `sb_wing_l`, `sb_wing_r` |
| `ak.build_wolf_monster(palette=None)` | `root` | Quái dạng sói/thú bốn chân | Quay `+Z`, chân chạm `y=0`, `MeshStandardMaterial` |

Palette màu tier chuẩn của game: `ak.TIER_COLORS` = `["#a8e6cf", "#5ce1e6", "#ffd166", "#ff9f43", "#ee5253", "#a55eea", "#ffeaa7"]` (tier 1..7). Khi nhận mô tả tiếng Việt ("kiếm lửa đỏ", "giáp ngọc bích"), hãy truyền `color` / `accent` tùy chỉnh hoặc tự dựng bằng primitive cho sát mô tả thay vì chỉ đổi màu mặc định.

### Primitive & helper tự do

- Vật liệu: `ak.mat(name, hex_color, metallic=0.0, roughness=0.75, emission=None, emission_strength=0.0, alpha=1.0, double_sided=False)` — tạo Principled BSDF -> Three.js `MeshStandardMaterial`. Luôn dùng hàm này (không dùng material custom node lạ khiến game không có `emissive` cho hit-flash).
- Hình khối Three.js space:
  - `ak.box3(name, size=(sx, sy, sz), pos=(x, y, z), rot=(rx, ry, rz), material=m, parent=p, pivot=(0, 0, 0))`
  - `ak.cyl3(name, r_bottom, r_top=None, height=0.5, segments=8, pos=(...), rot=(...), material=m, parent=p, axis="y", pivot=(0, 0, 0), smooth=False)`
  - `ak.cone3(name, radius, height=0.5, segments=6, pos=(...), rot=(...), material=m, parent=p, axis="y", pivot=(0, 0, 0))`
  - `ak.sphere3(name, radius, pos=(...), scale=(sx, sy, sz), material=m, parent=p, subdiv=1, smooth=False)`
  - `ak.torus3(name, major_r, minor_r, pos=(...), rot=(...), material=m, parent=p, major_seg=20, minor_seg=6)`
  - `ak.segment3(name, p0, p1, r0, r1=None, segments=8, material=m, parent=p)` — nối 2 điểm Three bất kỳ (sừng cong, đuôi, cành cây, lông vũ...).
  - `ak.empty(name, loc=(bx, by, bz), size=0.1, parent=p)` — tạo Empty làm pivot/nhóm; hoặc `empty(..., loc_three=(tx, ty, tz))`.
- Hàn khớp / lưới / xương:
  - `ak.join_meshes(objs, name, parent=None)` — gộp nhiều mesh thành 1 mesh (giảm draw call, giữ multi-material từng face).
  - `ak.mirror_x(obj, name=None)` — nhân bản đối xứng qua mặt phẳng `x=0` (đã xử lý normal ngoài và giữ bone/parent).
  - `ak.build_armature(name, bone_specs)` — `bone_specs` lấy từ `ak.canonical_humanoid_bones()` (đã sửa tên/vị trí phù hợp yêu cầu, nhưng **không đổi tên 22 xương chuẩn**).
  - `ak.bind_rigid(mesh_obj, arm, bone_name)` — bind rigid một mesh vào xương (phù hợp phong cách low-poly tiên hiệp, ổn định, không lỗi trọng số).
  - `ak.attach_bone(obj, arm, bone_name, world_pos_three=(...), world_rot_three=(0, 0, 0))` — gắn mesh/Empty vào xương với vị trí world Three chính xác, world rotation identity ở rest.
  - `ak.body_region(obj, region)` — gắn tag `bodyRegion` vào `userData` (export qua `export_extras=True`). Giá trị: `'torso'`, `'head'`, `'arms'`, `'legs'`, `'feet'`, `'back'`, `'weapon'`.
  - `ak.bone_attachment_frame(name, bone_name)` — tạo Empty root-level có sẵn ma trận triệt tiêu rest rotation của xương. **Bắt buộc dùng cho giày (`boots`)** và mọi asset tĩnh được game add thẳng vào một bone mà không set rotation.
- Vòng xoay & cánh:
  - `ak.spin_ring(name, major_r, minor_r, pos_three, material)` / `ak.ground_halo(...)` — tạo mesh tên `spin_ring` / `halo` **nằm ngang**, khi game chạy `node.rotation.z = t` vòng tròn sẽ xoay phẳng quanh trục đứng Y chứ **không bị lật nghiêng**.
  - `ak.make_flapping_wing(name, side, hinge_pos_three, build_wing_fn, parent=None, beast=False)` — tạo cụm cánh có pivot bản lề tại gốc cánh (`beast=True` đặt tên `sb_wing_l`/`sb_wing_r`, `False` đặt `wing_left`/`wing_right`).
  - `ak.add_ride_seat(mount_root_obj, loc_three)` — tạo `RideSeat` là **con trực tiếp của `mount_root_obj`**.
- Xuất & kiểm tra:
  - `ak.scene_stats(arm=None)` -> số object, triangle, bone...
  - `ak.export_glb(filepath, objects=None, animations=True, apply_modifiers=False)` -> `{ path, bytes, objectsExported }`. Luôn để `apply_modifiers=False` cho mesh có Skin/Armature modifier.
  - `ak.render_previews(out_dir, prefix="asset", views=("front_iso", "back_iso", "side"), resolution=(640, 640), engine="BLENDER_EEVEE", frame=None)` — render PNG xem nhanh vào `tmp/previews/` (không lưu vào `public/`). Studio `Stage_*` được tự dọn sau render.
  - `ak.finish(filepath, objects=None, arm=None, animations=False, preview_dir=None, ...)` — export + stats + preview 1 lần, in ra dòng `ASSET_KIT_RESULT={...json...}`.

## 5. Nhân vật chính (`player/player.glb`)

### Cấu trúc bắt buộc
- **22 xương humanoid chuẩn** (`PlayerSkeleton.validate()` kiểm tra 7 xương bắt buộc `Hips, Spine, Head, LeftUpperArm, RightUpperArm, LeftUpperLeg, RightUpperLeg` nhưng nên đủ cả 22 để animation đẹp). Tên chính xác, viết hoa/thường như bảng dưới (không dùng dấu chấm/khoảng trắng).
- Có thể thêm 4 xương phụ: `Hair`, `Robe`, `Cape`, `Ribbon` (`SECONDARY_BONES`).
- `Hips` là cha của `Spine` và 2 xương đùi; `Root` là cha của `Hips` (đặt tại `(0,0,0)`). `SkinnedMesh` / mesh bind rigid đều được (test đã pass với rigid-bound mesh trên armature).

### Vị trí head xương lúc rest (Three.js world space, nhân vật cao ~1.85m, búi tóc tới ~2.18m)

| Xương | Head `(x, y, z)` | Xương cha | Ghi chú pose local (`pb.rotation_euler` độ) |
|---|---|---|---|
| `Root` | `(0, 0, 0)` | — | Gốc mặt đất, thường để identity |
| `Hips` | `(0, 0.88, 0)` | `Root` | Bone đứng: `+rot.x` ngả trước `+Z`, `-rot.x` ngả sau `-Z`; `loc.y` dờ lên/xuống (mét, ví dụ `-0.64` hạ sát đất) |
| `Spine` | `(0, 1.04, 0)` | `Hips` | `+rot.x` cúi về trước, `-rot.x` ngửa ra sau |
| `Chest` | `(0, 1.38, 0)` | `Spine` | `rot.y` xoay người qua trái/phải (`+rot.y` xoay theo chiều thuận tay phải quanh trục đứng) |
| `Neck` | `(0, 1.68, 0)` | `Chest` | Như `Spine` |
| `Head` | `(0, 1.82, 0)` | `Neck` | `+rot.x` cúi đầu, `-rot.x` ngửa đầu |
| `LeftShoulder` / `RightShoulder` | `(-0.28, 1.58, 0)` / `(0.28, 1.58, 0)` | `Chest` | `+rot.x` đưa vai về trước |
| `LeftUpperArm` / `RightUpperArm` | `(-0.36, 1.58, 0)` / `(0.36, 1.58, 0)` | Shoulder tương ứng | Chi dốc xuống: `+rot.x` **giơ tay về trước `+Z`** (vd. `95` độ giơ ngang cao), `-rot.x` đưa ra sau; `Right` `+rot.z` dạng ra `+X`, `Left` `-rot.z` dạng ra `-X` |
| `LeftForearm` / `RightForearm` | `(-0.36, 1.26, 0)` / `(0.36, 1.26, 0)` | `UpperArm` tương ứng | `+rot.x` gập khuỷu tay đưa cẳng tay lên/trước |
| `LeftHand` / `RightHand` | `(-0.36, 1.00, 0)` / `(0.36, 1.00, 0)` | `Forearm` tương ứng | Bàn tay |
| `LeftUpperLeg` / `RightUpperLeg` | `(-0.13, 0.80, 0)` / `(0.13, 0.80, 0)` | `Hips` | `+rot.x` bước đùi về trước `+Z`; `Left` `-rot.z` dạng đùi trái ra `-X`, `Right` `+rot.z` dạng đùi phải ra `+X` |
| `LeftLowerLeg` / `RightLowerLeg` | `(-0.13, 0.38, 0)` / `(0.13, 0.38, 0)` | `UpperLeg` tương ứng | **`-rot.x` gập gối về sau** (vd. `-58` khi ngồi cưỡi) |
| `LeftFoot` / `RightFoot` | `(-0.13, 0.02, 0.04)` / `(0.13, 0.02, 0.04)` | `LowerLeg` tương ứng | Bàn chân |
| `LeftToe` / `RightToe` | `(-0.13, 0, 0.16)` / `(0.13, 0, 0.16)` | `Foot` tương ứng | Mũi chân |
| `Hair` (phụ) | `(0, 1.98, -0.04)` | `Head` | Không key NLA — `PlayerAnimator` tự xoay `rotation.x` |
| `Robe` (phụ) | `(0, 0.83, 0)` | `Hips` | Như trên (váy) |
| `Cape` (phụ) | `(0, 1.56, -0.20)` | `Chest` | Như trên (áo choàng) |
| `Ribbon` (phụ) | `(0, 1.43, -0.24)` | `Chest` | Như trên (dải lưng) |

### Vùng cơ thể (`body_region`) để trang bị ẩn phần thân dưới áo giáp
- `torso`: thân áo (`Torso`, `InnerRobeFront`, cổ áo...) — bị ẩn khi mặc `armor`.
- `arms`: tay áo, bao tay, bả vai, bàn tay — bị ẩn khi mặc `armor` (vì `armor` có sẵn ống tay/giáp tay).
- `legs`: chân và **váy ngoài (`RobeSkirt`), đai lưng (`BeltSash`)** — nên giữ váy ở `legs` chứ không để `torso` để mặc giáp không hở eo lộ ngực.
- `head`: đầu, tóc, tai mắt; `feet`: giày mặc định; `back`: áo choàng (`back` không nằm trong list ẩn của armor nên giữ được áo choàng).

### 14 Animation Clip — tên NLA track phải khớp TUYỆT ĐỐI
Game tìm clip theo `name.toLowerCase()` trong `clipsByName`, key từ tên NLA track xuất ra glTF animation. Đủ 14 tên sau (đã kiểm chứng đủ 14/14):

`Idle`, `Walk`, `Run`, `TurnLeft`, `TurnRight`, `RideIdle`, `RideMove`, `Mount`, `Dismount`, `Cast`, `SkillCast`, `Hit`, `Death`, `Revive`

Quy ước:
- Clip loop (`Idle, Walk, Run, TurnLeft, TurnRight, RideIdle, RideMove`) nên mẫu pose đầu và cuối khớp nhau để không giật khớp.
- Thời gian clip nên bám `ANIM_CONFIGS` trong `src/player/PlayerAnimationStateMachine.ts` (`Mount` 0.35s, `Dismount` 0.3s, `Cast` 0.28s, `SkillCast` 0.36s, `Hit` 0.22s, `Revive` 0.45s, `Death` 0.6s). Nếu clip dài hơn/đã chỉnh `timeScale` thì action chạy theo `timeScale` của `ANIM_CONFIGS` còn state machine chuyển state theo `duration` — giữ duration khớp bảng trên là mượt nhất. `asset_kit.add_player_animations` đã đặt đúng các thời gian này và FPS 30.
- Khi tự viết hàm pose mới cho `add_player_animations` hoặc tự keyframe: `pose_bone.rotation_mode = 'XYZ'`, `pose_bone.rotation_euler = (rad_x, rad_y, rad_z)`, `pose_bone.location` (đơn vị mét trong bone local; riêng `Hips` local Y là trục đứng thế giới). Dùng `ak._apply_pose(arm, pose_dict)` với `pose_dict = {"BoneName": {"rot": (deg_x, deg_y, deg_z), "loc": (lx, ly, lz)}}` cho nhanh.
- Không keyframe 4 xương phụ `Hair/Robe/Cape/Ribbon` (game tự điều khiển sau `mixer.update`). Game cũng tự premultiply yaw quay hướng (`facing`) vào `Hips.quaternion` sau `mixer.update`, nên không cần (và không nên) xoay hướng `Hips` 180° trong clip.
- `Mount`/`RideIdle`/`RideMove`: game tự cộng thêm `rideHeight` vào `hips.position.y` sau `mixer.update`, nên clip chỉ cần pose ngồi cưỡi bình thường quanh chiều cao hông rest `0.88`.

### `halo` và `DefaultWeaponMesh`
- `halo`: vòng hào quang dưới chân (`halo.rotation.z` được game tăng dần). Bắt buộc nằm phẳng dưới `.rotation.z`: dùng `ak.ground_halo("halo", 0.62, (0, 0.04, 0), m_halo)` hoặc `ak.spin_ring("halo", ...)`. (Trong `build_cultivator_player` hàm này đã làm đúng.)
- `DefaultWeaponMesh`: phải là **một `THREE.Mesh` có `material` là một `MeshStandardMaterial` đơn** (không phải mảng material) vì `PlayerVisualController.setRealmVisual` đổi màu `material.color` và `material.emissive` trực tiếp. `_build_sword_mesh` trong `asset_kit` tạo đúng cấu trúc này và parent vào `Socket_RightHand`. Nếu tự chế kiếm mặc định mới, hãy join thành 1 mesh dùng 1 material đơn.

## 6. 8 Socket gắn trang bị (đã test vị trí & world rotation identity ở rest)

Trong Blender đặt tên Empty là `Socket_<Name>` và gắn vào xương bằng `ak.attach_bone(e, arm, bone, world_pos_three=..., world_rot_three=(0, 0, 0))` (hoặc `ak.add_player_sockets(arm)`). `PlayerSkeleton` tìm `Socket_<Name>`, nếu thiếu sẽ tự tạo với offset mặc định.

| Tên socket trong code (`getSocket`) | Tên node GLB | Xương cha | Vị trí world lúc rest (Three) | Local offset so với bone head |
|---|---|---|---|---|
| `Head` | `Socket_Head` | `Head` | `(0, 2.06, 0)` | `(0, 0.24, 0)` |
| `LeftHand` | `Socket_LeftHand` | `LeftHand` | `(-0.36, 0.94, 0.06)` | `(0, -0.06, 0.06)` |
| `RightHand` | `Socket_RightHand` | `RightHand` | `(0.36, 0.94, 0.08)` | `(0, -0.06, 0.08)` |
| `Back` | `Socket_Back` | `Chest` | `(0, 1.52, -0.22)` | `(0, 0.14, -0.22)` |
| `Waist` | `Socket_Waist` | `Hips` | `(0, 0.86, 0.18)` | `(0, -0.02, 0.18)` |
| `ShoulderLeft` | `Socket_ShoulderLeft` | `LeftShoulder` | `(-0.36, 1.64, 0)` | `(-0.08, 0.06, 0)` |
| `ShoulderRight` | `Socket_ShoulderRight` | `RightShoulder` | `(0.36, 1.64, 0)` | `(0.08, 0.06, 0)` |
| `FloatingArtifact` | `Socket_FloatingArtifact` | `Chest` | `(0, 1.80, -0.58)` | `(0, 0.42, -0.58)` |

Quan trọng: world rotation identity ở rest nghĩa là **trục local `+Z` của socket hướng ra trước mặt nhân vật (`+Z` thế giới), `+Y` hướng lên trời** — ngay cả `Socket_Back` (`z` thế giới `-0.22` phía sau lưng) thì local `+Z` của nó vẫn hướng về phía trước người! Do đó giáp ngực gắn vào `Socket_Back` phải đặt `pos.z` dương (`+0.22`) để phủ lên ngực (`world z ≈ 0`), đừng đặt `z` âm (sẽ lọt ra sau lưng).

## 7. Bảng đặt file GLB vào đúng slot trong game

`sync-asset-manifest.mjs` quét đệ quy `public/assets/models/<thư_mục_con>/*.glb` và ghi vào `src/assets/generatedAssets.json` dưới dạng `category:key` (`key` = tên file không đuôi, riêng `player/player.glb` hoặc `base.glb` -> key `base`).

| Đối tượng | Đường dẫn file trong `public/assets/models/` | Key manifest | Cách game gắn & quy ước origin/mesh |
|---|---|---|---|
| Nhân vật chính | `player/player.glb` | `player:base` | `PlayerModel.create` -> `PlayerSkeleton` -> `PlayerVisualController` |
| Vũ khí (`weapon_t1..t7`) | `outfits/weapon_tN.glb` | `outfits:weapon_tN` | Gắn `Socket_RightHand`. Origin tại chuôi tay cầm `(0,0,0)`, lưỡi kiếm chĩa `+Z` (dài ~0.9–1.2m). Khi trang bị sẽ ẩn `DefaultWeaponMesh` |
| Giáp (`armor_t1..t7`) | `outfits/armor_tN.glb` | `outfits:armor_tN` | Gắn `Socket_Back` + ẩn region `torso` & `arms`. Origin quanh `(0,0,0)` tương ứng vị trí sau lưng/cổ; ngực áo giáp đặt local `(0, -0.13, 0.22)`, bả vai `(±0.34, 0.09, 0.22)` |
| Mũ / vương miện (`helmet_t1..t7`) | `outfits/helmet_tN.glb` | `outfits:helmet_tN` | Gắn `Socket_Head` (world `(0, 2.06, 0)` ngang búi tóc). Vương miện búi tóc đặt quanh origin `(0,0,-0.03)`; nếu là mũ chụp cả đỉnh đầu thì hạ tâm mũ xuống local `y ≈ -0.2` |
| Giày (`boots_t1..t7`) | `outfits/boots_tN.glb` | `outfits:boots_tN` | Game add trực tiếp GLB vào `LeftFoot` và `node.clone()` add vào `RightFoot` **không set position/rotation**, không mirror X. **BẮT BUỘC** dùng `ak.bone_attachment_frame(name, "LeftFoot")` làm root và tạo giày **đối xứng trục X** quanh origin (`pos=(0, 0.04, 0.03)`), dùng `export_glb(path, objects=[frame], animations=False)` |
| Dây chuyền / ngọc bội (`necklace_t1..t7`) | `accessories/necklace_tN.glb` | `accessories:necklace_tN` | Gắn `Socket_Waist` (world `(0, 0.86, 0.18)` trước bụng). Đẩy mặt dây chuyền ra local `z ≈ +0.15..+0.18` để không chìm vào váy |
| Nhẫn (`ring_t1..t7`) | `accessories/ring_tN.glb` | `accessories:ring_tN` | Gắn `Socket_LeftHand`. Vòng nhẫn dùng `ak.torus3` (mặc định nằm ngang XZ) quanh origin, bán kính ~`0.048`, ngọc ở `(0, 0.055, 0)` |
| Pháp bảo (`artifact_t1..t7`) | `artifacts/artifact_tN.glb` (cũng nhận `outfits/` hoặc `accessories/`) | `artifacts:artifact_tN` | Gắn `Socket_FloatingArtifact` (sau lưng cao `(0, 1.80, -0.58)`). Game chạy `artifactNode.rotation.z = t*1.25` và `artifactNode.position.y = sin(t*2.6)*0.09`: **origin phải ở tâm pháp bảo `(0,0,0)`**, disc/gương nằm mặt phẳng XY đối diện `+Z` (`cyl3(..., axis="z")`, `torus3(..., rot=(90,0,0))`), không đặt lệch `pos.y` trên root node |
| Thú cưỡi (`mount_t1..t7`) | `mounts/mount_tN.glb` | `mounts:mount_tN` | `RideSeat` là **con trực tiếp root** (`seat.position.y` = `rideHeight`, game cộng vào `Hips.position.y`); có `wing_left` & `wing_right` (game set `rotation.z = ±flap`, nên `wing_left` bên `-X` và `wing_right` bên `+X` — xem `build_crane_mount`), `spin_ring` nằm ngang. **`isFlying` do game tính theo `tier >= 4`** (tier 1–3 là thú cưỡi mặt đất) |
| Thần thú (`beast_t1..t7`) | `spirit-beasts/beast_tN.glb` (nhận cả `beasts/`) | `spiritBeasts:beast_tN` | Root được game tự đặt `position = (beastX, 0.18 + bob, beastZ)` và `rotation.y = beastFacing` -> mô hình phải **quay mặt `+Z` ở local**, chân thân quanh `y ≈ 0..0.6` để bay lơ lửng đẹp. Cánh tùy chọn tên `sb_wing_l` / `sb_wing_r` (game set `wL.rotation.z = flap`, `wR.rotation.z = -flap`, nên đặt `sb_wing_l` ở `-X`, `sb_wing_r` ở `+X` và dựng vị trí gốc cánh bằng local position của pivot Empty — xem `build_spirit_fox`). Khi `quality === 'LOW'` game không đập cánh |
| Quái vật | `monsters/<monsterId>.glb` (ví dụ `hac_lang.glb`, `linh_ho.glb`) | `monsters:<monsterId>` | `ModelRegistry.clone('monsters', id)` bọc trong `rig.body` với `scale = def.scale` và `rotation.y = atan2(dx, dz)` -> **quái phải quay mặt `+Z` ở local**, chân chạm `y = 0`. Material bằng Principled BSDF (`MeshStandardMaterial`); **2 material khác nhau đầu tiên** được clone làm `hitFlashMaterials` (hiệu ứng nháy sáng khi dính đòn) nên nên có material thân chính và material accent/phát sáng riêng. Đỉnh đầu nên `< 1.75m` (thanh máu/tên ở `y=1.75`; boss/`thiet_giap_yeu` thanh máu ở `3.55m` * `def.scale`) |
| Đạo cụ / cảnh vật | `props/<key>.glb` | `props:<key>` | Key hợp lệ trong `ProceduralModels`: `npc`, `tree_pine`, `tree_peach`, `rock`, `pavilion`, `portal_gate`, `lantern` |

ID thật trong dữ liệu game (để user gõ tên tiếng Việt hoặc mô tả, agent tự ánh xạ sang ID đúng):
- Trang bị: `weapon_t1..weapon_t7`, `armor_t1..armor_t7`, `helmet_t1..helmet_t7`, `boots_t1..boots_t7`, `necklace_t1..necklace_t7`, `ring_t1..ring_t7`, `artifact_t1..artifact_t7`. Tên hiển thị lấy trong `data/items/items.json`.
- Thần thú: item có `type: 'spirit_beast'` (`beast_t1..beast_t7`).
- Thú cưỡi: item có `type: 'mount'` (`mount_t1..mount_t7`, tier >= 4 là thú bay).
- Quái: `data/monsters/monsters.json` — ví dụ `hac_lang`, `linh_ho`, `thiet_giap_yeu`, `bang_lang`, `huyet_bat`, `huyet_ma`, `hu_khong_linh`, `co_vuc_thu`, `son_xa`, `hoa_diem_thu`... (tra file JSON để lấy `id`, `scale`, `tier` chính xác — hiện có 5 quái đã có GLB thật trong `public/assets/models/monsters/`).

**Quy tắc tra bucket của `PlayerEquipment`:** với mọi slot trang bị (`weapon, helmet, armor, boots, necklace, ring, artifact`), game tra theo thứ tự `outfits` -> `accessories`, và riêng slot `artifact` (OutfitSlot `'Back'`) được bổ sung tra tiếp `artifacts`. Vì vậy đặt file theo bảng trên là dùng được ngay, không cần sửa code game.

## 8. Giới hạn hiệu năng (budget) và chất liệu

Theo `docs/PLAYER_ASSET_PIPELINE.md`:
- `1 unit = 1m`, tỉ lệ nhân vật chuẩn cao `1.75–1.85m` (không tính búi tóc).
- Player base: `<= 2500` triangles, `<= 32` bones (bộ canonical đủ 26 xương đã dùng). Trang bị rời (`outfit`/accessory piece): `<= 800` triangles mỗi mảnh. Dùng `segments=6..8` cho tay chân/trụ tròn, `subdiv=1` cho cầu mắt/búi tóc để giữ low-poly tiên hiệp gọn nhẹ trên mobile.
- Quái/mount/prop: giữ low-poly gọn (`segments` 5–8, ưu tiên flat shading/Bevel nhỏ vừa phải, tránh subdiv modifier nặng). Với mesh có Armature modifier thì `export_glb(..., apply_modifiers=False)`.
- Luôn kiểm tra `ak.scene_stats(arm)` sau khi build. Nếu thấy thừa triangle thì giảm `segments`/`major_seg`/`subdiv` trước khi xuất bản cuối.

## 9. Quy trình chuẩn mỗi khi tạo hoặc sửa asset theo prompt

1. **Hiểu yêu cầu & tra ID**: tra `data/items/items.json` hoặc `data/monsters/monsters.json` nếu prompt chỉ nói tên tiếng Việt ("kiếm hỏa long tầng 5", "quái hỏa diễm thú", "thú cưỡi tầng 4"). Nếu user yêu cầu asset **mới lạ khác item có sẵn** (ví dụ vũ khí đặc biệt không thuộc `weapon_t1..7`), vẫn có thể xuất GLB vào `props/` hoặc thay `weapon_tN` tương ứng theo ý user — luôn nói rõ đã gán vào ID/slot nào.
2. **Không ghi đè mù file có sẵn**: trước khi ghi vào `public/assets/models/...`, kiểm tra file đã tồn tại chưa. Nếu user yêu cầu thay model cho ID đó thì cứ xuất đè; nếu chỉ chạy kiểm thử nội bộ thì xuất vào `tmp/` và dọn sạch, **không** để asset test lọt vào `public/assets/models/`. Tuyệt đối không xóa các GLB có sẵn của user (`monsters/*.glb`...) và không dùng `git checkout`/`git restore`/`git stash` làm mất thay đổi chưa commit.
3. **Dựng trong Blender**: mở instance qua `tools.blender.session({ action: "launch", headless: true })` (hoặc dùng instance sẵn có), chạy `exec` với `asset_kit` (`importlib.reload(ak)`, `ak.reset_scene()` trước mỗi asset độc lập). Tùy biến thêm chi tiết riêng theo mô tả của user (sừng, cánh, họa tiết, vải bay, kiếm hỏa/kiếm băng...) bằng các hàm `*3` + `segment3` + `mat` để model không bị giống hệt nhau.
4. **Kiểm tra định lượng & thị giác trước khi xuất**:
   - Dùng `scene` / `inspect` / `measure` hoặc `exec` đo bounding box Three (đổi qua `ak.to_three`) để chắc: đúng chiều hướng `+Z` (mặt mũi/trước ngực ở `z > 0`), chân chạm `y ≈ 0` (đối với player/quái), không lộn pháp tuyến (có thể kiểm `bm.calc_volume(signed=True) > 0` và `matrix_world` determinant dương).
   - Render PNG vào `tmp/previews/` bằng `ak.render_previews(...)` để lưu minh họa/kiểm tra nếu cần (luôn đảm bảo không sót `Stage_*` trong scene trước khi export asset sau — gọi `ak.reset_scene()` giữa các asset là sạch nhất).
5. **Xuất GLB vào `public/assets/models/...`** bằng `ak.export_glb(...)`. Với player: `animations=True`, `objects=None` (để gồm cả armature, skinned meshes, sockets, sword, halo — `export_glb` đã loại `Stage_*`). Với asset tĩnh: `animations=False`, `objects=[root]`.
6. **Đóng instance mình đã mở** (`tools.blender.session({ action: "close", pid })`).
7. **Đồng bộ & kiểm tra manifest**:
   ```bash
   npm run assets:sync
   npm run validate:assets
   ```
   - Nếu `validate:assets` báo lỗi file thiếu hoặc GLB header sai thì sửa ngay, không bỏ qua.
   - Sau khi thêm/sửa GLB trong `public/`, game đang mở cần **tải lại trang (F5 / reload)** để `ModelRegistry.preload()` nạp lại manifest mới. Báo rõ điều này cho user trong câu trả lời cuối.
8. **Kiểm tra code khi có sửa TypeScript/JS**: chạy `npm run typecheck`, `npm test`, `npm run build` nếu có chỉnh sửa file `src/` hoặc `scripts/`.

## 10. Các lệnh tiện ích đã thêm trong `package.json`

| Lệnh | Tác dụng |
|---|---|
| `npm run assets:sync` | Quét `public/assets/models/**/*.glb` (kiểm tra magic `glTF` & version 2) và ghi `src/assets/generatedAssets.json` |
| `npm run validate:assets` | Kiểm tra các file JSON dữ liệu, icon SVG, và kiểm tra mọi GLB trong `generatedAssets.json` tồn tại + đúng header GLB v2 |
| `npm run blender:doctor` | Chạy `rust-blender-mcp doctor` + kiểm tra đường dẫn `blender.exe` (cross-shell, không lỗi `%LOCALAPPDATA%`) |
| `npm run blender:ping` | Gọi `Ping` qua `scripts/blender-mcp-call.mjs` tới bridge Blender (tự launch nếu cần) |
