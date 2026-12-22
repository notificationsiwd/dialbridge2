export type CallState =
  | 'IDLE'
  | 'RINGING_INCOMING'
  | 'DIALING'
  | 'ACTIVE'
  | 'HOLD';

export type CallDirection = 'incoming' | 'outgoing' | 'missed' | 'rejected';

export type SmsDirection = 'incoming' | 'outgoing';

export type SmsStatus = 'queued' | 'sent' | 'delivered' | 'received' | 'failed';

export type ClientRole = 'controller' | 'device';

export type AudioRoute = 'earpiece' | 'speaker' | 'wired' | 'bluetooth';

export type UserRole = 'admin' | 'user';

export type UserStatus = 'active' | 'suspended';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  roomId: string;
  createdAt: number;
}

export interface AuthStatus {
  needsAdminSetup: boolean;
  adminConfiguredViaEnv: boolean;
  allowSelfRegistration: boolean;
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  roomId: string;
  createdAt: number;
  deviceName: string | null;
  deviceConnected: boolean;
  deviceIsVirtual: boolean;
  deviceBattery: number | null;
  activeCallState: CallState | null;
  totalCalls: number;
  pairingCode: string;
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  onlinePhones: number;
  totalCalls: number;
  allowSelfRegistration: boolean;
  users: AdminUserSummary[];
}

export type DeviceCommandType =
  | 'PLACE_CALL'
  | 'ANSWER_CALL'
  | 'REJECT_CALL'
  | 'END_CALL'
  | 'SET_MUTE'
  | 'SET_SPEAKER'
  | 'SET_HOLD'
  | 'SET_AUDIO_ROUTE'
  | 'SEND_DTMF'
  | 'SYNC_LOGS'
  | 'SEND_SMS'
  | 'SYNC_SMS'
  | 'MERGE_CALLS';

export interface ActiveCall {
  id: string;
  number: string;
  contactName: string;
  direction: 'incoming' | 'outgoing';
  state: CallState;
  startedAt: number;
  answeredAt: number | null;
  muted: boolean;
  speaker: boolean;
  onHold: boolean;
  simSlot: number;
  lastDtmf: string;
}

export interface CallLogEntry {
  id: string;
  number: string;
  contactName: string;
  direction: CallDirection;
  timestamp: number;
  durationSec: number;
  simSlot: number;
}

export interface SmsMessage {
  id: string;
  number: string;
  body: string;
  direction: SmsDirection;
  status: SmsStatus;
  simSlot: number;
  timestamp: number;
  error?: string;
}

export interface IntegrationSettings {
  hasApiKey: boolean;
  apiKeyPrefix: string | null;
  apiKeyCreatedAt: number | null;
  webhookUrl: string;
  webhookHasSecret: boolean;
}

export type LlmProviderId = 'openrouter';

export interface LlmModelSlot {
  provider: LlmProviderId;
  model: string;
}

export interface AiProviderStatus {
  openrouter: boolean;
}

export interface AiTranscriptTurn {
  role: 'user' | 'assistant' | 'system';
  text: string;
  rawStt?: string;
  provider?: string;
  model?: string;
  latencyMs?: number;
  timestamp: number;
}

export interface AiCallRecord {
  id: string;
  number: string;
  contactName: string;
  simSlot: number;
  source: 'web' | 'api';
  status: 'completed' | 'no_answer' | 'failed';
  startedAt: number;
  endedAt: number;
  durationSec: number;
  voiceId: string;
  sttModel: string;
  ttsModel: string;
  language: 'en' | 'hi' | 'auto';
  systemPrompt: string;
  summary: string;
  transcript: AiTranscriptTurn[];
}

export interface BulkDtmfRecord {
  id: string;
  campaignId: string;
  campaignName: string;
  number: string;
  contactName: string;
  simSlot: number;
  source: 'web' | 'api';
  status: 'completed' | 'no_answer' | 'skipped' | 'failed';
  dtmfDigit: string | null;
  dtmfLabel: string | null;
  dtmfAt: number | null;
  durationSec: number;
  timestamp: number;
}

export type IvrMode = 'dtmf_route' | 'ai_voice';

export type IvrRouteAction = 'conference' | 'sms_alert' | 'hangup';

export interface IvrRouteRule {
  digit: string;
  label: string;
  action: IvrRouteAction;
  forwardNumber: string;
  alertNumber: string;
  alertMessage: string;
}

export interface InboundIvrRecord {
  id: string;
  callerNumber: string;
  callerName: string;
  simSlot: number;
  mode: IvrMode;
  status: 'routed_conference' | 'sms_alert_sent' | 'ai_completed' | 'no_input' | 'ended';
  dtmfDigit: string | null;
  dtmfLabel: string | null;
  forwardedTo: string | null;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  hasRecording: boolean;
  recordingMimeType: string | null;
  recordingSizeBytes: number;
  summary: string;
  transcript: AiTranscriptTurn[];
}

export interface AiCallJobPayload {
  jobId: string;
  number: string;
  contactName?: string;
  simSlot: 1 | 2;
  systemPrompt: string;
  greeting?: string;
  voiceId: string;
  sttModel: string;
  ttsModel: string;
  language: 'en' | 'hi' | 'auto';
  vocabulary: string[];
  llmChain: LlmModelSlot[];
  maxDurationSec: number;
}

export interface BulkCampaignJobPayload {
  campaignId: string;
  campaignName: string;
  contacts: Array<{ number: string; contactName: string }>;
  simSlot: 1 | 2;
  messageText?: string;
  voiceId?: string;
  ttsModel?: string;
  delaySec: number;
  autoCutSec: number;
  ringTimeoutSec: number;
  cooldownSec: number;
  dtmfLabels: Record<string, string>;
  hangupOnDtmf: boolean;
}

export interface DeviceInfo {
  id: string;
  name: string;
  androidVersion: string;
  carrierName: string;
  batteryLevel: number;
  isDefaultDialer: boolean;
  isVirtual: boolean;
  connected: boolean;
  lastSeen: number;
}

export interface BridgeEventLog {
  id: string;
  timestamp: number;
  source: 'controller' | 'device' | 'server';
  action: string;
  detail: string;
}

export interface RoomSnapshot {
  roomId: string;
  pairingCode: string;
  controllerCount: number;
  device: DeviceInfo | null;
  activeCall: ActiveCall | null;
  callLogs: CallLogEntry[];
  smsMessages: SmsMessage[];
  aiCallRecords: AiCallRecord[];
  bulkDtmfRecords: BulkDtmfRecord[];
  inboundIvrRecords: InboundIvrRecord[];
  events: BridgeEventLog[];
}

export interface CommandPayload {
  type: DeviceCommandType;
  number?: string;
  contactName?: string;
  simSlot?: number;
  enabled?: boolean;
  audioRoute?: AudioRoute;
  digit?: string;
  smsId?: string;
  body?: string;
  commandId?: string;
}

export interface DeviceEventPayload {
  type:
    | 'DEVICE_STATUS'
    | 'CALL_STATE'
    | 'CALL_LOG_SYNC'
    | 'HEARTBEAT'
    | 'SMS_RECEIVED'
    | 'SMS_STATUS'
    | 'SMS_SYNC';
  device?: Partial<
    Pick<
      DeviceInfo,
      | 'name'
      | 'androidVersion'
      | 'carrierName'
      | 'batteryLevel'
      | 'isDefaultDialer'
      | 'isVirtual'
    >
  >;
  call?: {
    id?: string;
    number?: string;
    contactName?: string;
    direction?: 'incoming' | 'outgoing';
    state: CallState;
    muted?: boolean;
    speaker?: boolean;
    onHold?: boolean;
    simSlot?: number;
    endReason?: 'completed' | 'missed' | 'rejected';
  };
  logs?: Array<{
    id: string;
    number: string;
    contactName?: string;
    direction: CallDirection;
    timestamp: number;
    durationSec: number;
    simSlot?: number;
  }>;
  sms?: {
    id?: string;
    number?: string;
    body?: string;
    status?: SmsStatus;
    simSlot?: number;
    timestamp?: number;
    error?: string;
  };
  smsList?: Array<{
    id: string;
    number: string;
    body: string;
    direction: SmsDirection;
    status?: SmsStatus;
    simSlot?: number;
    timestamp?: number;
  }>;
}

export type ServerToClientMessage =
  | { type: 'INIT'; snapshot: RoomSnapshot }
  | { type: 'SNAPSHOT'; snapshot: RoomSnapshot }
  | { type: 'COMMAND'; command: CommandPayload; from: 'controller' }
  | { type: 'AI_CALL_JOB'; job: AiCallJobPayload }
  | { type: 'BULK_CAMPAIGN_JOB'; job: BulkCampaignJobPayload }
  | { type: 'ERROR'; message: string };
