import { createMMKV } from "react-native-mmkv";

// 全局唯一的 MMKV 实例，替代 AsyncStorage：
// - 同步读写，无需 await，性能约为 AsyncStorage 的 30 倍
// - 底层为二进制 mmap 文件，而非 XML / SQLite
// 全应用复用同一实例，避免重复创建。
export const storage = createMMKV();
