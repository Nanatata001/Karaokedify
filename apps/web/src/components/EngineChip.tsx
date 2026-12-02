import type { EngineCapabilities } from '../lib/contracts';
import type { EngineEndpoint, EngineMode } from '../lib/engineClient';
import type { WsStatus } from '../lib/wsClient';
import { MODE_LABEL_TH } from '../lib/th';

export interface EngineChipProps {
  endpoint: EngineEndpoint | null;
  socketStatus: WsStatus;
  capabilities?: EngineCapabilities | null;
}

const SOCKET_LABEL: Record<WsStatus, string> = {
  idle: 'ยังไม่เชื่อมต่อ',
  connecting: 'กำลังเชื่อมต่อ',
  open: 'เชื่อมต่อแล้ว',
  closed: 'ขาดการเชื่อมต่อ',
};

export function EngineChip({ endpoint, socketStatus, capabilities }: EngineChipProps) {
  const mode: EngineMode = endpoint?.mode ?? 'offline';
  const live = mode !== 'offline';
  return (
    <div className={`chip chip--engine${live ? ' chip--live' : ' chip--offline'}`}>
      <span className="chip__dot" aria-hidden="true" />
      <span>{MODE_LABEL_TH[mode]}</span>
      {live && <span className="chip__meta">{SOCKET_LABEL[socketStatus]}</span>}
      {capabilities?.gpuName && <span className="chip__meta">{capabilities.gpuName}</span>}
    </div>
  );
}
