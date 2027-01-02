# TIÊN ĐẠO – MOBILE 3D

Game nhập vai tiên hiệp **3D Low-poly** phong cách gameplay **Võ Lâm Truyền Kỳ 1**, chạy trực tiếp trên trình duyệt điện thoại (Android & iPhone), hoàn toàn **Single-Player**, không backend và hỗ trợ **PWA / Offline**.

## Tính năng đã triển khai
- **Đồ họa 3D Low-poly (Three.js + WebGL2)**: Bản đồ Thanh Vân Sơn với địa hình, đường đá, hồ nước linh khí, cầu gỗ, đình lục giác, cổng bí cảnh, cây tùng/đào, đèn lồng đá và quái vật có cấu trúc khớp rõ ràng.
  - *Lưu ý*: Các model 3D hiện tại là **asset thủ tục tạm thời** (`src/assets/ProceduralModels.ts`) để kiểm thử gameplay. Pipeline thay thế model `.glb` thật đã sẵn sàng qua `src/assets/AssetManager.ts` (`GLTFLoader`).
- **Camera Isometric cố định**: Bám mượt theo nhân vật, giới hạn biên bản đồ, hỗ trợ phóng to/thu nhỏ có giới hạn, tự thích ứng màn hình dọc/ngang.
- **Điều khiển di động**: Joystick ảo cảm ứng 8 hướng bên trái (kèm hỗ trợ bàn phím `WASD`/phím mũi tên và `Space`/`1-4`/`F` khi test trên máy tính), nút đánh thường, 4 nút kỹ năng và nút `AUTO` bên phải.
- **Chiến đấu & Auto Combat**: HP, MP, Công, Thủ, Chí mạng, Hồi chiêu, Số sát thương nổi, 4 kỹ năng tiên hiệp (`Ngự Kiếm`, `Liên Kiếm`, `Hồi Xuân`, `Lôi Kích`), chết & hồi sinh.
- **AI Quái vật FSM**: `IDLE`, `PATROL`, `CHASE`, `ATTACK`, `DEAD`, `RESPAWN` có giới hạn khoảng cách và giảm tần suất cập nhật ở xa.
- **Hệ thống MMORPG cơ bản**: Túi đồ, trang bị (vũ khí, đạo bào, pháp bảo), chỉ số nhân vật, chuỗi 3 nhiệm vụ tân thủ, rơi vật phẩm.
- **Tối ưu hiệu năng di động**: 3 mức chất lượng `LOW` / `MEDIUM` / `HIGH` tự nhận diện phần cứng ban đầu, Object Pooling cho hiệu ứng VFX, Chunk visibility culling, Dynamic resolution fallback và bảng **Performance Monitor** (FPS, Frame time, Draw call, Triangle, Entity, FX, Texture, RAM).
- **Lưu trữ IndexedDB & PWA Offline**: Tự động lưu định kỳ, lưu khi ẩn tab, xuất file save JSON, reset dữ liệu, Manifest & Service Worker cache app shell.

## Cài đặt & Chạy thử
```bash
pnpm install
pnpm dev
```

## Kiểm thử & Build
```bash
pnpm validate:assets
pnpm typecheck
pnpm test
pnpm build
```

## Trạng thái kiểm thử
- **Đã triển khai**: Kiến trúc repository, Engine Three.js, bản đồ 3D, nhân vật, quái vật AI, combat, auto combat, kỹ năng, VFX pool, UI cảm ứng, túi đồ/trang bị/nhiệm vụ, IndexedDB save, PWA Service Worker, GitHub Actions CI/CD.
- **Đã kiểm thử tự động**: `tsc --noEmit` (TypeScript strict), `vitest run` (unit tests combat/inventory/quests/save), `validate-assets.mjs`, `vite build`.
- **Chưa kiểm thử trên thiết bị thật**: Benchmark FPS thực tế trên Android Chrome / iOS Safari và chế độ Add to Home Screen offline trên phần cứng di động.
