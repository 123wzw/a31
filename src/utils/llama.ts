import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface LlamaStatus {
  is_running: boolean;
  token_speed: number;
  memory_usage_mb: number;
  tokens_generated: number;
  context_used: number;
  context_total: number;
  prompt_tokens: number;
  is_restarting: boolean;
}

export interface LlamaConfig {
  model_path: string;
  model_file: string;
  n_ctx: number;
  n_threads: number;
}

export interface ModelInfo {
  name: string;
  path: string;
}

export interface SnapshotInfo {
  name: string;
  path: string;
  created_at: string;
  size_mb: number;
  context_used: number;
  context_total: number;
  description: string;
}

export class LlamaService {
  private statusCallback: ((status: LlamaStatus) => void) | null = null;
  private unlisten: (() => void) | null = null;

  async start(config: LlamaConfig): Promise<string> {
    return await invoke<string>('start_llama', { config });
  }

  async stop(): Promise<string> {
    return await invoke<string>('stop_llama');
  }

  async getStatus(): Promise<LlamaStatus> {
    return await invoke<LlamaStatus>('get_llama_status');
  }

  async updateNCtx(n_ctx: number): Promise<string> {
    return await invoke<string>('update_n_ctx', { n_ctx });
  }

  async sendInput(input: string): Promise<string> {
    return await invoke<string>('send_input', { input });
  }

  async getAvailableModels(): Promise<ModelInfo[]> {
    return await invoke<ModelInfo[]>('get_available_models');
  }

  async saveSnapshot(name: string, description: string): Promise<SnapshotInfo> {
    return await invoke<SnapshotInfo>('save_snapshot', { name, description });
  }

  async loadSnapshot(snapshotPath: string): Promise<string> {
    return await invoke<string>('load_snapshot', { snapshotPath: snapshotPath });
  }

  async listSnapshots(): Promise<SnapshotInfo[]> {
    return await invoke<SnapshotInfo[]>('list_snapshots');
  }

  async deleteSnapshot(snapshotPath: string): Promise<string> {
    return await invoke<string>('delete_snapshot', { snapshotPath });
  }

  async subscribeToStatus(callback: (status: LlamaStatus) => void): Promise<void> {
    this.statusCallback = callback;
    
    this.unlisten = await listen<LlamaStatus>('llama-status', (event) => {
      if (this.statusCallback) {
        this.statusCallback(event.payload);
      }
    });

    const initialStatus = await this.getStatus();
    callback(initialStatus);
  }

  unsubscribe(): void {
    if (this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
    this.statusCallback = null;
  }
}

export const llamaService = new LlamaService();