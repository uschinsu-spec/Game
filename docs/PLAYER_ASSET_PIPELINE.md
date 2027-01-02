# Player 3D & Blender Asset Pipeline

Tài liệu quy chuẩn tạo, rig, skinning và xuất `.glb` từ Blender cho hệ thống Player 3D của **Tiên Đạo Mobile 3D**.

## 1. Cấu trúc thư mục Asset

```text
public/assets/models/
├── player/         # Base humanoid character (player.glb)
├── outfits/        # Skinned modular outfits (Body, Head, Hands, Feet, Back)
├── accessories/    # Static/socket attachments (vũ khí, mũ, ngọc bội)
├── mounts/         # Thú cưỡi & phi kiếm (có node RideSeat)
├── spirit-beasts/  # Linh thú đồng hành
└── artifacts/      # Pháp bảo bay quanh nhân vật
```

## 2. Quy chuẩn hệ trục, đơn vị và tỉ lệ

- **Đơn vị**: `1 unit = 1 mét` (Three.js standard).
- **Chiều cao nhân vật**: `~1.75 – 1.85 m` (phù hợp camera isometric).
- **Hướng Forward**: `+Z` trong Three.js (từ Blender xuất **GLTF +Y Up**, mặt nhân vật nhìn về `-Y` trong Blender để thành `+Z` sau export).
- **Origin (Gốc tọa độ)**: đặt tại `(0, 0, 0)` ngay giữa hai bàn chân trên mặt đất.
- **Ngân sách Mobile**:
  - Nhân vật chính: `<= 2,500` triangles, `<= 32` bones.
  - Trang phục / phụ kiện: `<= 800` triangles mỗi món.
  - Thú cưỡi / linh thú: `<= 1,800` triangles.
  - Texture (nếu có): `512x512` hoặc `1024x1024` tối đa, ưu tiên vertex color / flat-shaded PBR để nhẹ cho mobile.

## 3. Quy chuẩn đặt tên Xương (Skeleton)

`PlayerSkeleton.ts` hỗ trợ tên chuẩn sau (và tự ánh xạ alias Mixamo / Rigify):

```text
Root
└── Hips
    ├── Spine
    │   └── Chest
    │       ├── Neck
    │       │   └── Head
    │       ├── LeftShoulder -> LeftUpperArm -> LeftForearm -> LeftHand
    │       └── RightShoulder -> RightUpperArm -> RightForearm -> RightHand
    ├── LeftUpperLeg -> LeftLowerLeg -> LeftFoot -> LeftToe
    └── RightUpperLeg -> RightLowerLeg -> RightFoot -> RightToe
```

Xương phụ (Secondary bones): `Hair`, `Robe`, `Cape`, `Ribbon`.

## 4. Quy chuẩn Socket gắn phụ kiện

Có thể đặt Empty node trong Blender với tiền tố `Socket_` (nếu thiếu, `PlayerSkeleton` tự tạo trên xương tương ứng):

- `Socket_Head` (gắn trên `Head`)
- `Socket_LeftHand` (gắn trên `LeftHand`)
- `Socket_RightHand` (gắn trên `RightHand` — vũ khí hướng mũi theo `+Z`)
- `Socket_Back` (gắn trên `Chest`)
- `Socket_Waist` (gắn trên `Hips`)
- `Socket_ShoulderLeft` / `Socket_ShoulderRight`
- `Socket_FloatingArtifact` (gắn trên `Chest` ở phía sau)

Đối với **Thú cưỡi (`mounts/*.glb`)**: bắt buộc có Empty node tên `RideSeat` tại vị trí mông/lưng ngồi của nhân vật.

## 5. Quy chuẩn Animation Clips

Tên NLA Track / Action trong GLB khớp với `PlayerAnimState` (không phân biệt hoa thường):

- Loop: `Idle`, `Walk`, `Run`, `TurnLeft`, `TurnRight`, `RideIdle`, `RideMove`
- One-shot: `Cast`, `SkillCast`, `Hit`, `Death`, `Revive`, `Mount`, `Dismount`

## 6. Quy trình Export GLB từ Blender

1. Chọn Armature + Mesh (Apply Transform `Ctrl+A` -> Rotation & Scale trước khi rig/export).
2. Kiểm tra Weight Paint sạch (tối đa 4 weights/vertex).
3. `File -> Export -> glTF 2.0 (.glb)`:
   - Format: `glTF Binary (.glb)`
   - Include: `Selected Objects`
   - Transform: `+Y Up` = Checked
   - Data -> Mesh: `Apply Modifiers`, `Normals` = Checked
   - Animation: `Animation`, `NLA Tracks`, `Sampling Rate = 30`
   - Material: `Standard / Principled BSDF` (không dùng shader node Blender-only).
4. Đặt file vào `public/assets/models/...` và khai báo đường dẫn vào `src/assets/assetManifest.ts`.
5. Khởi động lại game; nếu GLB thiếu xương hoặc lỗi tải, `PlayerModel` tự động fallback sang mô hình thủ tục.
