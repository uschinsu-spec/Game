# Kiến trúc kỹ thuật – Tiên Đạo Mobile 3D

## Nguyên tắc thiết kế
- **Single-Player Offline**: Toàn bộ gameplay, AI, combat và save data chạy trên thiết bị qua trình duyệt (không backend, không WebSocket, không multiplayer).
- **Tách biệt hệ thống**: Logic tính sát thương (`CombatCalculator`), túi đồ/trang bị (`InventorySystem`), nhiệm vụ (`QuestSystem`) tách khỏi Three.js và UI (`Zustand` store chỉ nhận snapshot định kỳ).
- **Hiệu năng di động trước tiên**:
  - `Renderer` giới hạn `pixelRatio`, hỗ trợ `LOW` / `MEDIUM` / `HIGH` và hạ dynamic resolution khi FPS xuống thấp.
  - `Lighting` chỉ dùng 1 `DirectionalLight` đổ bóng (tắt trên `LOW`).
  - `SkillVFXPool` tái sử dụng mesh/particle để tránh cấp phát rác (GC spike).
  - `WorldManager` chia chunk 24x24 và ẩn/hiện theo tầm nhìn quanh nhân vật.
  - `MonsterEntity` giảm tần suất cập nhật AI khi ở xa người chơi.

## Pipeline thay thế Model 3D (.glb)
Các model hiện tại trong `src/assets/ProceduralModels.ts` là **asset thủ tục tạm thời** có cấu trúc khớp rõ ràng. Khi có file `.glb` nén (DRACO/Meshopt/KTX2):
1. Đặt file vào `public/assets/characters/`, `public/assets/monsters/`, `public/assets/environments/`.
2. Gọi `AssetManager.loadGLB(url)` thay thế hàm tạo mesh tương ứng trong `ProceduralModels.ts`.
3. Chạy `pnpm validate:assets` trước khi push lên GitHub.
