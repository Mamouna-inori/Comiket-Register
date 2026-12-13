import {
  SyncOp, applyRemoteOp, ensureHostSubscriptions, getDbSnapshot, subscribeStore,
} from './store';
import { stripUndefined } from './types';

/**
 * 端末連携（コミケ版は親機専用、2026-12-13）。
 *
 * コミケ版（元版・Firebase）を親機、ローカル版（TIMSレジ）を子機にする
 * WebRTC手動ペアリング。親機が接続コード（SDP offer、QR表示可）を出し、
 * 子機が応答コード（SDP answer）を返す往復で直接つながる。同一LAN／
 * テザリング／Tailscale内が確実。モバイル回線同士は公開STUNで直接経路を
 * 試みるが、対称NAT等ではつながらないことがある。
 *
 * 逆（ローカル版親機＋コミケ版子機）は不可。コミケ版には子機・サーバー
 * 接続のUIが無く、接続コードの版識別（edition）でも弾く二重防御:
 * コミケ版からの応答コードを受け付けたら、理由を子機へ返して切断する。
 *
 * 子機の書き込みは操作（SyncOp）として親機で直列適用され、Firebaseへ
 * 反映される。最新スナップショット（ローカル版 LocalDb 互換形式）が
 * 全子機へ配信される。
 */

export type PeerRole = 'none' | 'host';
export interface PeerState {
  role: PeerRole;
  /** 接続中の子機台数 */
  peerCount: number;
  /** ペアリング待ち（コード発行済み・未接続）の子機枠数 */
  pendingCount: number;
  status: string;
  error: string;
  /** 予期せぬ切断の告知（下部帯直上の赤帯。確認操作で消えるまで残る） */
  disconnectNotice: string;
  /** 切断告知の通し番号（エラー音を1回だけ鳴らす判定用） */
  disconnectSeq: number;
}

let state: PeerState = {
  role: 'none', peerCount: 0, pendingCount: 0, status: '', error: '',
  disconnectNotice: '', disconnectSeq: 0,
};
const listeners = new Set<() => void>();
export function getPeerState(): PeerState { return state; }
export function subscribePeer(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function setState(patch: Partial<PeerState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
function announceDisconnect(message: string) {
  setState({
    disconnectNotice: message,
    disconnectSeq: state.disconnectSeq + 1,
    status: message,
  });
}
/** 切断告知を確認して閉じる（赤帯の「確認」ボタン） */
export function clearDisconnectNotice() {
  if (state.disconnectNotice) setState({ disconnectNotice: '' });
}

// ---- シグナリングコードの符号化（SDPをgzip圧縮＋base64url、ローカル版と共通） ----
const CODE_PREFIX = 'TIMS1.';
/** 版識別: 'comiket'=コミケ版（親機専用）／'local'=ローカル版（TIMSレジ） */
export type PeerEdition = 'comiket' | 'local';
export const THIS_EDITION: PeerEdition = 'comiket';
export interface SignalPayload {
  v: 1; kind: 'offer' | 'answer'; sdp: string;
  /** 発行元の版。旧ローカル版コードには無い（ローカル版として扱う） */
  edition?: PeerEdition;
  /** 親機がゲストか（子機はゲストのみ選択可になる） */
  hostGuest?: boolean;
}
/**
 * 応答コードを受け付けてよいか判定する。コミケ版は親機専用のため、
 * コミケ版からの応答（＝コミケ版を子機にする逆接続）はエラーメッセージで
 * 弾く。版識別の無い旧ローカル版コードは従来通り受け付ける。
 */
export function answerRejection(payload: SignalPayload): string | null {
  if (payload.edition === 'comiket') {
    return 'コミケ版は子機になれません（コミケ版は親機専用です）。' +
      'コミケ版を親機、ローカル版（TIMSレジ）を子機にして接続してください';
  }
  return null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToBytes(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function gzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    const stream = new Blob([bytes as BlobPart]).stream()
      .pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeSignal(payload: SignalPayload): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const gz = await gzip(raw);
  // 'g'=gzip圧縮、'r'=無圧縮（CompressionStreamが無い環境向け）
  return CODE_PREFIX + (gz ? `g${bytesToBase64Url(gz)}` : `r${bytesToBase64Url(raw)}`);
}
/**
 * QRコードで読み取りやすくするため、DataChannel接続に不要なSDP行を落とす。
 * 残すのは v/o/s/t/m/c と ice-ufrag/ice-pwd/fingerprint/setup/mid/
 * sctp-port/candidate 等の接続必須行のみ。候補行は経路そのものなので残す。
 */
export function stripSdp(sdp: string): string {
  const dropPrefixes = [
    'a=group:', 'a=extmap', 'a=msid-semantic:', 'a=ice-options:',
    'a=max-message-size:', 'a=rtcp-mux', 'a=rtcp-rsize',
  ];
  return sdp.split(/\r\n|\n/)
    .filter((line) => line && !dropPrefixes.some((p) => line.startsWith(p)))
    .join('\r\n') + '\r\n';
}
export async function decodeSignal(code: string): Promise<SignalPayload> {
  const text = code.trim().replace(/\s+/g, '');
  if (!text.startsWith(CODE_PREFIX)) throw new Error('コードの形式が違います');
  const body = text.slice(CODE_PREFIX.length);
  const kind = body[0];
  let bytes = base64UrlToBytes(body.slice(1));
  if (kind === 'g') bytes = await gunzip(bytes);
  else if (kind !== 'r') throw new Error('コードの形式が違います');
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SignalPayload;
  if (parsed.v !== 1 || (parsed.kind !== 'offer' && parsed.kind !== 'answer') ||
      typeof parsed.sdp !== 'string' ||
      (parsed.edition !== undefined && parsed.edition !== 'comiket' && parsed.edition !== 'local') ||
      (parsed.hostGuest !== undefined && typeof parsed.hostGuest !== 'boolean')) {
    throw new Error('コードの内容が壊れています');
  }
  return parsed;
}

// ---- 大きいメッセージの分割（DataChannelのメッセージ上限対策） ----
export const CHUNK_SIZE = 16384;
export function chunkMessage(id: string, text: string): string[] {
  const total = Math.max(1, Math.ceil(text.length / CHUNK_SIZE));
  const parts: string[] = [];
  for (let i = 0; i < total; i += 1) {
    parts.push(JSON.stringify({
      t: 'chunk', id, i, total, data: text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
    }));
  }
  return parts;
}
export class ChunkReassembler {
  private buffers = new Map<string, { total: number; parts: Map<number, string> }>();
  /** チャンクを受け取り、揃ったら元の文字列を返す（未完はnull） */
  push(raw: string): string | null {
    let msg: { t?: string; id?: string; i?: number; total?: number; data?: string };
    try { msg = JSON.parse(raw); } catch { return null; }
    if (msg.t !== 'chunk' || typeof msg.id !== 'string' ||
        typeof msg.i !== 'number' || typeof msg.total !== 'number' ||
        typeof msg.data !== 'string') return null;
    let buf = this.buffers.get(msg.id);
    if (!buf) { buf = { total: msg.total, parts: new Map() }; this.buffers.set(msg.id, buf); }
    buf.parts.set(msg.i, msg.data);
    if (buf.parts.size < buf.total) return null;
    this.buffers.delete(msg.id);
    let out = '';
    for (let i = 0; i < buf.total; i += 1) out += buf.parts.get(i) ?? '';
    return out;
  }
}

// ---- WebRTC 親機 ----
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];
/** ICE収集待ち。STUN到達待ちで固まらないよう上限を設け、host候補だけでも出す */
export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

interface HostPeer {
  id: string;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  connected: boolean;
  lastSeen: number;
  /** 版の組み合わせ不可で拒否する子機（接続直後に理由を返して切断する） */
  rejectMessage?: string;
}
const hostPeers = new Map<string, HostPeer>();
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeStore: (() => void) | null = null;
let msgSeq = 0;
let opQueue: Promise<void> = Promise.resolve();

function sendRaw(channel: RTCDataChannel, text: string) {
  if (channel.readyState !== 'open') return;
  msgSeq += 1;
  for (const part of chunkMessage(`m${msgSeq}`, text)) channel.send(part);
}
async function snapshotMessage(): Promise<string> {
  const db = getDbSnapshot();
  const raw = new TextEncoder().encode(JSON.stringify(stripUndefined(db)));
  const gz = await gzip(raw);
  return gz
    ? JSON.stringify({ t: 'snapshot', gz: bytesToBase64Url(gz) })
    : JSON.stringify({ t: 'snapshot', db });
}

function refreshHostState() {
  const peers = [...hostPeers.values()];
  setState({
    role: 'host',
    peerCount: peers.filter((p) => p.connected).length,
    pendingCount: peers.filter((p) => !p.connected).length,
  });
}
async function broadcastSnapshot() {
  const open = [...hostPeers.values()].filter((p) => p.connected && p.channel);
  if (open.length === 0) return;
  const text = await snapshotMessage();
  for (const p of open) if (p.channel) sendRaw(p.channel, text);
}
function scheduleBroadcast() {
  if (broadcastTimer) clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => { void broadcastSnapshot(); }, 60);
}

function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const p of [...hostPeers.values()]) {
      if (!p.connected || !p.channel) continue;
      if (now - p.lastSeen > 12000) { closeHostPeer(p.id, true); continue; }
      sendRaw(p.channel, JSON.stringify({ t: 'ping' }));
    }
  }, 3000);
}
function stopHeartbeatIfIdle() {
  if (state.role === 'none' && heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

let hostGuestFlag = false;
/** 親機の現在ユーザーがゲストかを連携層へ伝える。接続中の子機へも即時通知し、
 * 子機側はゲストのみ選択可能になる（解除も同様に伝わる）。 */
export function setHostGuest(guest: boolean) {
  if (hostGuestFlag === guest) return;
  hostGuestFlag = guest;
  for (const p of hostPeers.values()) {
    if (p.connected && p.channel) {
      sendRaw(p.channel, JSON.stringify({ t: 'hello', edition: THIS_EDITION, role: 'host', hostGuest: guest }));
    }
  }
}
export function isHostGuest(): boolean { return hostGuestFlag; }

/** 親機: 子機1台分の接続コード（offer）を発行する。複数回呼べば複数子機可 */
export async function hostCreateOfferCode(): Promise<string> {
  // 全モード・全イベントを購読してスナップショットを揃えておく
  ensureHostSubscriptions();
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const channel = pc.createDataChannel('tims-sync');
  const id = `peer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const peer: HostPeer = { id, pc, channel, connected: false, lastSeen: Date.now() };
  hostPeers.set(id, peer);
  const reassembler = new ChunkReassembler();
  channel.onopen = () => {
    peer.lastSeen = Date.now();
    if (peer.rejectMessage) {
      // 逆接続（コミケ版子機）: 理由を返してから切断する
      sendRaw(channel, JSON.stringify({ t: 'reject', message: peer.rejectMessage }));
      setState({ error: peer.rejectMessage });
      setTimeout(() => closeHostPeer(id, false), 300);
      return;
    }
    peer.connected = true;
    refreshHostState();
    setState({ status: '子機が接続しました', error: '', disconnectNotice: '' });
    sendRaw(channel, JSON.stringify({ t: 'hello', edition: THIS_EDITION, role: 'host', hostGuest: hostGuestFlag }));
    void broadcastSnapshot();
  };
  channel.onclose = () => closeHostPeer(id, true);
  channel.onmessage = (e) => {
    peer.lastSeen = Date.now();
    const text = reassembler.push(String(e.data));
    if (!text) return;
    void handleHostMessage(peer, text);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      closeHostPeer(id, true);
    }
  };
  if (!unsubscribeStore) unsubscribeStore = subscribeStore(scheduleBroadcast);
  startHeartbeat();
  refreshHostState();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc);
  const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
  return encodeSignal({ v: 1, kind: 'offer', sdp: stripSdp(sdp), edition: THIS_EDITION, hostGuest: hostGuestFlag });
}

async function handleHostMessage(peer: HostPeer, text: string) {
  let msg: { t?: string; op?: SyncOp };
  try { msg = JSON.parse(text); } catch { return; }
  if (msg.t === 'ping') {
    if (peer.channel) sendRaw(peer.channel, JSON.stringify({ t: 'pong' }));
    return;
  }
  if (msg.t === 'op' && msg.op) {
    // 親機が直列適用し、store変更通知で全子機へ配信される
    // （改名等の非同期操作が並行に走らないようキューで直列化）
    opQueue = opQueue.then(async () => {
    try {
      await applyRemoteOp(msg.op!);
    } catch (e) {
      const message = e instanceof Error && e.message
        ? e.message
        : '子機の操作を適用できませんでした。子機側で再ペアリングしてください';
      setState({ error: message });
      // 子機にも理由を返し、楽観適用を最新スナップショットで戻す
      if (peer.channel) sendRaw(peer.channel, JSON.stringify({ t: 'op-error', message }));
      scheduleBroadcast();
      return;
    }
    scheduleBroadcast();
    });
    await opQueue;
  }
}

/** 親機: 子機から返された応答コードを受け付ける（発行済み枠のうち未接続のもの） */
export async function hostAcceptAnswerCode(code: string): Promise<void> {
  const payload = await decodeSignal(code);
  if (payload.kind !== 'answer') throw new Error('応答コードではありません（子機のコードを貼ってください）');
  const peer = [...hostPeers.values()].find((p) => !p.connected);
  if (!peer) throw new Error('接続待ちの枠がありません。先に接続コードを発行してください');
  const rejection = answerRejection(payload);
  if (rejection) {
    // 逆接続は接続直後に理由を返して切断する（親機画面にもエラー表示）
    peer.rejectMessage = rejection;
    setState({ error: rejection });
  }
  await peer.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
  setState({ status: '接続中…（つながらない場合は回線を確認してください）', error: rejection ?? '' });
  // 一定時間つながらなければ案内を出す
  setTimeout(() => {
    if (hostPeers.has(peer.id) && !peer.connected && !peer.rejectMessage) {
      setState({
        error: 'まだ接続できていません。対称NAT等で直接経路が無い可能性があります。' +
          '親機スマホのテザリング／同一Wi-Fiに子機をつなぐと確実です',
      });
    }
  }, 15000);
}

function closeHostPeer(id: string, announce: boolean) {
  const peer = hostPeers.get(id);
  if (!peer) return;
  const wasConnected = peer.connected;
  hostPeers.delete(id);
  try { peer.channel?.close(); } catch { /* ignore */ }
  try { peer.pc.close(); } catch { /* ignore */ }
  if (hostPeers.size === 0) {
    unsubscribeStore?.();
    unsubscribeStore = null;
    setState({ role: 'none', peerCount: 0, pendingCount: 0, status: '' });
    if (announce && wasConnected) {
      announceDisconnect('子機との接続が切れました（接続中の子機は0台です）');
    }
    stopHeartbeatIfIdle();
  } else {
    refreshHostState();
    if (announce && wasConnected) {
      const rest = [...hostPeers.values()].filter((p) => p.connected).length;
      announceDisconnect(`子機1台との接続が切れました（接続中の子機は残り${rest}台です）`);
    }
  }
}
export function hostDisconnectAll() {
  for (const id of [...hostPeers.keys()]) closeHostPeer(id, false);
  setState({ status: '親機を終了しました' });
}
