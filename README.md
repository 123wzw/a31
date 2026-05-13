# LLM 上下文管理器

一个基于 Tauri 2.0 + React + Tailwind CSS 开发的跨平台桌面应用，用于管理本地 LLM (llama.cpp) 的上下文窗口。

## 功能特性

- 🚀 启动/停止 llama.cpp 子进程
- 📊 实时展示当前的上下文 Token 使用情况
- 🎚️ 滑动条调整 `n_ctx` 参数 (512 - 32768)
- ⚡ 实时推送 Token 生成速度 (t/s)
- 💾 实时显存占用监控 (MB)
- 🧵 可配置线程数

## 技术栈

- **前端**: React 18 + TypeScript + Tailwind CSS + Vite
- **后端**: Tauri 2.0 + Rust
- **依赖**:
  - tokio: 异步运行时
  - sysinfo: 系统进程监控
  - regex: 日志解析

## 项目结构

```
.
├── src/
│   ├── components/
│   │   └── Dashboard.tsx      # 主界面组件
│   ├── utils/
│   │   └── llama.ts           # Tauri 交互工具类
│   ├── main.tsx                # React 入口
│   └── main.css               # 全局样式
├── src-tauri/
│   ├── src/
│   │   └── main.rs            # Rust 后端主文件
│   ├── Cargo.toml              # Rust 依赖配置
│   └── tauri.conf.json        # Tauri 配置
├── package.json                 # npm 依赖
└── vite.config.ts              # Vite 配置
```

## 安装和运行

### 前置要求

1. 安装 Node.js (推荐 18+)
2. 安装 Rust (按照 [Tauri 指南](https://tauri.app/v1/guides/getting-started/prerequisites)
3. 下载或编译 llama.cpp 可执行文件

### 安装依赖

```bash
npm install
```

### 开发模式

```bash
npm run tauri dev
```

### 构建生产版本

```bash
npm run tauri build
```

## 使用说明

1. 在"模型路径"输入框中填写 llama.cpp 可执行文件的完整路径
2. 使用滑动条调整 `n_ctx` 参数设置上下文窗口大小
3. 调整线程数（可选）
4. 点击"启动 Llama.cpp"按钮启动服务
5. 实时监控：
   - 运行状态
   - Token 生成速度 (t/s)
   - 显存占用 (MB)
   - 已生成 Token 数量
   - 上下文窗口使用率

## 注意事项

- ⚠️ llama.cpp 运行时无法修改 `n_ctx` 参数，需要先停止服务
- 确保模型路径指向正确的 llama.cpp 可执行文件
- 建议根据系统内存大小合理设置 `n_ctx` 参数

## Tauri 命令

| 命令 | 功能 |
|------|------|
| `start_llama` | 启动 llama.cpp 子进程 |
| `stop_llama` | 停止 llama.cpp 子进程 |
| `get_llama_status` | 获取当前状态 |
| `update_n_ctx` | 更新 n_ctx 参数 |
| `get_available_models` | 获取可用模型列表 |

## 事件

- `llama-status`: 实时推送 LlamaStatus 状态信息

## License

MIT