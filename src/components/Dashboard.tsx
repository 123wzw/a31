import React, { useState, useEffect } from 'react';
import { llamaService, LlamaStatus, LlamaConfig, SnapshotInfo } from '../utils/llama';

const Dashboard: React.FC = () => {
  const [status, setStatus] = useState<LlamaStatus>({
    is_running: false,
    token_speed: 0,
    memory_usage_mb: 0,
    tokens_generated: 0,
    context_used: 0,
    context_total: 2048,
    prompt_tokens: 0,
    is_restarting: false,
  });

  const [config, setConfig] = useState<LlamaConfig>({
    model_path: '',
    model_file: '',
    n_ctx: 2048,
    n_threads: 8,
  });

  const [modelPath, setModelPath] = useState('');
  const [modelFile, setModelFile] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([]);
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotDescription, setSnapshotDescription] = useState('');
  const [isSavingSnapshot, setIsSavingSnapshot] = useState(false);
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState(false);

  useEffect(() => {
    llamaService.subscribeToStatus((newStatus) => {
      setStatus(newStatus);
    });

    return () => {
      llamaService.unsubscribe();
    };
  }, []);

  useEffect(() => {
    loadSnapshots();
  }, []);

  const loadSnapshots = async () => {
    try {
      const snapshotList = await llamaService.listSnapshots();
      setSnapshots(snapshotList);
    } catch (err) {
      console.error('Failed to load snapshots:', err);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!status.is_running) {
      setError('Llama must be running to save a snapshot');
      return;
    }

    setIsSavingSnapshot(true);
    try {
      const result = await llamaService.saveSnapshot(snapshotName, snapshotDescription);
      setMessage(`Snapshot saved: ${result.name}`);
      setShowSnapshotModal(false);
      setSnapshotName('');
      setSnapshotDescription('');
      await loadSnapshots();
    } catch (err) {
      setError(err as string);
    } finally {
      setIsSavingSnapshot(false);
    }
  };

  const handleLoadSnapshot = async (snapshotPath: string) => {
    setIsLoadingSnapshot(true);
    try {
      const result = await llamaService.loadSnapshot(snapshotPath);
      setMessage(result);
      await loadSnapshots();
    } catch (err) {
      setError(err as string);
    } finally {
      setIsLoadingSnapshot(false);
    }
  };

  const handleDeleteSnapshot = async (snapshotPath: string) => {
    if (!window.confirm('Are you sure you want to delete this snapshot?')) {
      return;
    }

    try {
      const result = await llamaService.deleteSnapshot(snapshotPath);
      setMessage(result);
      await loadSnapshots();
    } catch (err) {
      setError(err as string);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString();
  };

  const handleStart = async () => {
    try {
      setError('');
      const result = await llamaService.start({
        ...config,
        model_path: modelPath,
        model_file: modelFile,
      });
      setMessage(result);
      await loadSnapshots();
    } catch (err) {
      setError(err as string);
    }
  };

  const handleStop = async () => {
    try {
      setError('');
      const result = await llamaService.stop();
      setMessage(result);
    } catch (err) {
      setError(err as string);
    }
  };

  const handleNCtxChange = async (value: number) => {
    setConfig(prev => ({ ...prev, n_ctx: value }));
    
    if (!status.is_running) {
      try {
        await llamaService.updateNCtx(value);
      } catch (err) {
        console.error('Failed to update n_ctx:', err);
      }
    }
  };

  const handleApplyNCtx = async () => {
    if (!status.is_running) return;
    
    setIsUpdating(true);
    setError('');
    setMessage('');
    
    try {
      const result = await llamaService.updateNCtx(config.n_ctx);
      setMessage(result);
    } catch (err) {
      setError(err as string);
    } finally {
      setIsUpdating(false);
    }
  };

  const contextPercentage = status.context_total > 0 
    ? Math.min((status.context_used / status.context_total) * 100, 100)
    : 0;

  const getContextColor = () => {
    if (contextPercentage < 50) return 'bg-green-500';
    if (contextPercentage < 80) return 'bg-yellow-500';
    return 'bg-red-500';
  };

  const displayStatus = status.is_restarting ? '热重启中...' : (status.is_running ? '运行中' : '已停止');
  const statusColor = status.is_restarting ? 'text-yellow-400' : (status.is_running ? 'text-green-400' : 'text-gray-500');
  const statusDotColor = status.is_restarting ? 'bg-yellow-500 animate-pulse' : (status.is_running ? 'bg-green-500' : 'bg-gray-500');

  return (
    <div className="min-h-screen bg-gray-900 text-white p-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold mb-8 text-center">LLM 上下文管理器</h1>

        {error && (
          <div className="bg-red-600 text-white p-4 rounded-lg mb-4">
            {error}
          </div>
        )}

        {message && (
          <div className="bg-green-600 text-white p-4 rounded-lg mb-4">
            {message}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-gray-800 rounded-xl p-6">
            <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full ${statusDotColor}`}></span>
              状态
            </h2>
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-gray-400">运行状态:</span>
                <span className={statusColor}>{displayStatus}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Token 速度:</span>
                <span className="text-blue-400 font-mono">{status.token_speed.toFixed(2)} t/s</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">显存占用:</span>
                <span className="text-purple-400 font-mono">{status.memory_usage_mb} MB</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">已生成 Token:</span>
                <span className="text-yellow-400 font-mono">{status.tokens_generated}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Prompt Token:</span>
                <span className="text-cyan-400 font-mono">{status.prompt_tokens}</span>
              </div>
            </div>
          </div>

          <div className="bg-gray-800 rounded-xl p-6">
            <h2 className="text-xl font-semibold mb-4">上下文窗口</h2>
            <div className="mb-4">
              <div className="flex justify-between mb-2">
                <span className="text-gray-400">已使用: {status.context_used}</span>
                <span className="text-gray-400">总计: {status.context_total}</span>
              </div>
              <div className="w-full bg-gray-700 rounded-full h-4 overflow-hidden">
                <div
                  className={`h-full ${getContextColor()} transition-all duration-300`}
                  style={{ width: `${contextPercentage}%` }}
                ></div>
              </div>
              <p className="text-right mt-2 text-sm text-gray-400">
                {contextPercentage.toFixed(1)}%
              </p>
            </div>
          </div>

          <div className="bg-gray-800 rounded-xl p-6">
            <h2 className="text-xl font-semibold mb-4">n_ctx 热更新设置</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-gray-400 mb-2">
                  上下文窗口大小: <span className="text-white font-mono">{config.n_ctx}</span>
                </label>
                <input
                  type="range"
                  min="512"
                  max="32768"
                  step="512"
                  value={config.n_ctx}
                  onChange={(e) => handleNCtxChange(parseInt(e.target.value))}
                  className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  disabled={isUpdating || status.is_restarting}
                />
                <div className="flex justify-between text-xs text-gray-500 mt-1">
                  <span>512</span>
                  <span>32768</span>
                </div>
              </div>
              {status.is_running && (
                <div className="space-y-2">
                  <p className="text-blue-400 text-sm">
                    💡 支持热更新：点击下方按钮将自动重启并应用新的 n_ctx 值
                  </p>
                  <button
                    onClick={handleApplyNCtx}
                    disabled={isUpdating || status.is_restarting}
                    className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-colors"
                  >
                    {isUpdating ? '应用中...' : '应用新 n_ctx 设置'}
                  </button>
                </div>
              )}
              {!status.is_running && (
                <p className="text-gray-500 text-sm">
                  ℹ️ 启动服务后可使用热更新功能
                </p>
              )}
            </div>
          </div>

          <div className="bg-gray-800 rounded-xl p-6">
            <h2 className="text-xl font-semibold mb-4">模型配置</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-gray-400 mb-2">Llama.cpp 可执行文件路径</label>
                <input
                  type="text"
                  value={modelPath}
                  onChange={(e) => setModelPath(e.target.value)}
                  placeholder="例如: /path/to/main"
                  className="w-full bg-gray-700 border border-gray-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-blue-500"
                  disabled={status.is_running}
                />
              </div>
              <div>
                <label className="block text-gray-400 mb-2">模型文件路径</label>
                <input
                  type="text"
                  value={modelFile}
                  onChange={(e) => setModelFile(e.target.value)}
                  placeholder="例如: /path/to/model.gguf"
                  className="w-full bg-gray-700 border border-gray-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-blue-500"
                  disabled={status.is_running}
                />
              </div>
              <div>
                <label className="block text-gray-400 mb-2">线程数</label>
                <input
                  type="number"
                  value={config.n_threads}
                  onChange={(e) => setConfig(prev => ({ ...prev, n_threads: parseInt(e.target.value) || 8 }))}
                  className="w-full bg-gray-700 border border-gray-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-blue-500"
                  disabled={status.is_running}
                  min="1"
                  max="64"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-center gap-4">
          {!status.is_running ? (
            <button
              onClick={handleStart}
              disabled={!modelPath || status.is_restarting}
              className="px-8 py-3 bg-green-600 hover:bg-green-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-colors"
            >
              启动 Llama.cpp
            </button>
          ) : (
            <button
              onClick={handleStop}
              disabled={status.is_restarting}
              className="px-8 py-3 bg-red-600 hover:bg-red-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-colors"
            >
              停止 Llama.cpp
            </button>
          )}
          
          <button
            onClick={() => setShowSnapshotModal(true)}
            disabled={!status.is_running}
            className="px-8 py-3 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-colors"
          >
            💾 保存快照
          </button>
        </div>

        {showSnapshotModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-gray-800 rounded-xl p-6 w-full max-w-md mx-4">
              <h3 className="text-xl font-semibold mb-4">保存会话快照</h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-gray-400 mb-2">快照名称</label>
                  <input
                    type="text"
                    value={snapshotName}
                    onChange={(e) => setSnapshotName(e.target.value)}
                    placeholder="输入快照名称（可选）"
                    className="w-full bg-gray-700 border border-gray-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-2">描述</label>
                  <textarea
                    value={snapshotDescription}
                    onChange={(e) => setSnapshotDescription(e.target.value)}
                    placeholder="输入快照描述（可选）"
                    rows={3}
                    className="w-full bg-gray-700 border border-gray-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div className="bg-gray-700 rounded-lg p-3">
                  <p className="text-sm text-gray-400">当前上下文: <span className="text-white font-mono">{status.context_used} / {status.context_total}</span></p>
                  <p className="text-sm text-gray-400">预计大小: <span className="text-white font-mono">~{(status.context_used * 128 / 1024 / 1024 + 50).toFixed(0)} MB</span></p>
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setShowSnapshotModal(false)}
                  className="flex-1 px-4 py-2 bg-gray-600 hover:bg-gray-700 rounded-lg font-semibold transition-colors"
                >
                  取消
                </button>
                <button
                  onClick={handleSaveSnapshot}
                  disabled={isSavingSnapshot}
                  className="flex-1 px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg font-semibold transition-colors"
                >
                  {isSavingSnapshot ? '保存中...' : '保存快照'}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-8 bg-gray-800 rounded-xl p-6">
          <h2 className="text-xl font-semibold mb-4">📸 会话快照管理</h2>
          <p className="text-gray-400 mb-4 text-sm">
            保存当前 KV 缓存状态到磁盘，下次启动时可直接加载，跳过预填充阶段
          </p>
          
          {snapshots.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <p className="text-4xl mb-2">📁</p>
              <p>暂无快照，启动服务后点击"保存快照"按钮创建</p>
            </div>
          ) : (
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {snapshots.map((snapshot, index) => (
                <div key={index} className="bg-gray-700 rounded-lg p-4">
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <h3 className="font-semibold text-white">{snapshot.name}</h3>
                      <p className="text-xs text-gray-400">{formatDate(snapshot.created_at)}</p>
                    </div>
                    <span className="text-sm bg-blue-600 px-2 py-1 rounded">{snapshot.size_mb} MB</span>
                  </div>
                  {snapshot.description && (
                    <p className="text-sm text-gray-400 mb-2">{snapshot.description}</p>
                  )}
                  <div className="flex items-center gap-4 text-xs text-gray-500 mb-3">
                    <span>上下文: {snapshot.context_used}/{snapshot.context_total}</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleLoadSnapshot(snapshot.path)}
                      disabled={isLoadingSnapshot}
                      className="flex-1 px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded text-sm font-medium transition-colors"
                    >
                      {isLoadingSnapshot ? '加载中...' : '加载快照'}
                    </button>
                    <button
                      onClick={() => handleDeleteSnapshot(snapshot.path)}
                      className="px-3 py-2 bg-red-600 hover:bg-red-700 rounded text-sm font-medium transition-colors"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-8 bg-gray-800 rounded-xl p-6">
          <h2 className="text-xl font-semibold mb-4">使用说明</h2>
          <ul className="text-gray-400 space-y-2 list-disc list-inside">
            <li>设置 llama.cpp 可执行文件和模型文件的完整路径</li>
            <li>调整 n_ctx 参数来设置上下文窗口大小（512 - 32768）</li>
            <li>✨ <strong className="text-blue-400">热更新功能</strong>：运行中可直接应用新的 n_ctx 值，无需手动停止</li>
            <li>📸 <strong className="text-purple-400">会话快照</strong>：随时保存当前 KV 缓存状态到磁盘</li>
            <li>加载快照可跳过预填充阶段，快速恢复之前的会话状态</li>
            <li>实时查看 Token 生成速度、显存占用和上下文使用情况</li>
            <li>状态指示器会在热重启时显示动画效果</li>
          </ul>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;