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

// ---- シグナリングコードの符号化（v2短縮バイナリ＋base64url、旧v1互換。ローカル版と共通） ----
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

/**
 * QRコードで読み取りやすくするため、DataChannel接続に不要なSDP行を落とす。
 * 残すのは v/o/s/t/m/c と ice-ufrag/ice-pwd/fingerprint/setup/mid/
 * sctp-port/max-message-size/candidate 等の接続必須行のみ。候補行は経路
 * そのものなので残す。v2短縮符号化の抽出元でもあるため、
 * max-message-size は落とさない（v2では可変長整数で保持する）。
 */
export function stripSdp(sdp: string): string {
  const dropPrefixes = [
    'a=group:', 'a=extmap', 'a=msid-semantic:', 'a=ice-options:',
    'a=rtcp-mux', 'a=rtcp-rsize',
  ];
  return sdp.split(/\r\n|\n/)
    .filter((line) => line && !dropPrefixes.some((p) => line.startsWith(p)))
    .join('\r\n') + '\r\n';
}

// ---- v2短縮符号化（必須項目のみバイナリ詰め＋base64url） ----
// SDPの定型行（v/o/s/t/m/c、group、ice-options等）は受信側でテンプレート
// から再構成し、コードには kind/edition/hostGuest/setup、ice-ufrag、
// ice-pwd、fingerprint(sha-256 32バイト)、mid、sctp-port、
// max-message-size、ICE候補だけを詰める。候補は foundation/component(1
// のみ。rtcp用component 2はDataChannelに不要なので落とす)/protocol/
// priority/address/port/type を保持し、srflx等の raddr/rport と
// generation等の拡張属性は接続判定に使われないため落とす。host/srflx/
// prflx/relay・UDP/TCP(tcptype付き)・IPv4/IPv6/mDNSホスト名
// （<uuid>.local は16バイトに詰める）はすべて保持し、完全重複候補だけ
// 除去する。解釈できない候補はその候補だけ落とし、必須項目
// （ice-ufrag/pwd、sha-256 fingerprint、使用可能候補）が欠けるSDPだけ
// 旧v1形式（stripSdp＋gzip）で発行する（理由はconsole.debug＋
// getLastSignalFallbackReason()で判別可）。
// 受信はv1/v2両対応（旧版が発行したコードも読める）。
const CODE_PREFIX_V2 = 'TIMS2.';
const SETUP_VALUES = ['actpass', 'active', 'passive', 'holdconn'] as const;
const CANDIDATE_TYPES = ['host', 'srflx', 'prflx', 'relay'] as const;
const TCP_TYPES = ['active', 'passive', 'so'] as const;

interface PackedCandidate {
  foundation: string;
  protocol: 'udp' | 'tcp';
  priority: number;
  /** 0=IPv4 1=IPv6 2=<uuid>.local 3=ホスト名文字列 */
  addrKind: 0 | 1 | 2 | 3;
  addrBytes: number[]; // addrKind 0/1/2 のとき
  addrText: string; // addrKind 3 のとき
  port: number;
  type: (typeof CANDIDATE_TYPES)[number];
  tcpType: (typeof TCP_TYPES)[number] | null;
}
interface PackedSignal {
  ufrag: string;
  pwd: string;
  mid: string;
  fingerprint: number[]; // 32バイト
  setup: (typeof SETUP_VALUES)[number];
  sctpPort: number;
  maxMessageSize: number; // 0=SDPに無し
  candidates: PackedCandidate[];
}

function isAsciiToken(text: string): boolean {
  return text.length > 0 && text.length <= 255 && /^[\x21-\x7e]+$/.test(text);
}
function parseIpv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}
function parseIpv6(text: string): number[] | null {
  let body = text;
  // 末尾のIPv4埋め込み（::ffff:192.168.0.1 等）を2グループへ変換
  const lastColon = body.lastIndexOf(':');
  if (lastColon >= 0 && body.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(body.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    body = `${body.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = body.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (s: string): number[] | null => {
    if (s === '') return [];
    const groups: number[] = [];
    for (const g of s.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      groups.push(parseInt(g, 16));
    }
    return groups;
  };
  let groups: number[];
  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    if (!left || !right || left.length + right.length > 7) return null;
    groups = [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
  } else {
    const all = parseGroups(body);
    if (!all || all.length !== 8) return null;
    groups = all;
  }
  const bytes: number[] = [];
  for (const g of groups) bytes.push(g >> 8, g & 0xff);
  return bytes;
}
function formatIpv6(bytes: number[]): string {
  const groups: number[] = [];
  for (let i = 0; i < 16; i += 2) groups.push((bytes[i] << 8) | bytes[i + 1]);
  // 最長の0連続（2グループ以上）を :: に圧縮する
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8;) {
    if (groups[i] !== 0) { i += 1; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j += 1;
    if (j - i > bestLen) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestLen < 2) return hex.join(':');
  const left = hex.slice(0, bestStart).join(':');
  const right = hex.slice(bestStart + bestLen).join(':');
  return `${left}::${right}`;
}
function parseCandidateAddress(text: string):
  Pick<PackedCandidate, 'addrKind' | 'addrBytes' | 'addrText'> | null {
  const v4 = parseIpv4(text);
  if (v4) return { addrKind: 0, addrBytes: v4, addrText: '' };
  if (text.includes(':') && !text.includes('%')) {
    const v6 = parseIpv6(text);
    if (v6) return { addrKind: 1, addrBytes: v6, addrText: '' };
    return null;
  }
  const uuid = /^([0-9a-fA-F]{8})-([0-9a-fA-F]{4})-([0-9a-fA-F]{4})-([0-9a-fA-F]{4})-([0-9a-fA-F]{12})\.local$/.exec(text);
  if (uuid) {
    const hex = uuid.slice(1).join('');
    const bytes: number[] = [];
    for (let i = 0; i < 32; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    return { addrKind: 2, addrBytes: bytes, addrText: '' };
  }
  // mDNS名・ゾーン付きIPv6等は文字列のまま保持する
  if (isAsciiToken(text)) return { addrKind: 3, addrBytes: [], addrText: text };
  return null;
}
function formatCandidateAddress(c: PackedCandidate): string {
  if (c.addrKind === 0) return c.addrBytes.join('.');
  if (c.addrKind === 1) return formatIpv6(c.addrBytes);
  if (c.addrKind === 2) {
    const hex = c.addrBytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
  }
  return c.addrText;
}

/** v2抽出に失敗してv1発行になる理由（開発時判別用。UIには出さない） */
export type SignalFallbackReason =
  | 'no-application-mline' | 'ice-credentials' | 'fingerprint' | 'no-usable-candidates';
let lastSignalFallbackReason: SignalFallbackReason | null = null;
/** 直近のencodeSignalがv1フォールバックした理由（v2発行時はnull） */
export function getLastSignalFallbackReason(): SignalFallbackReason | null {
  return lastSignalFallbackReason;
}

function extractPackedSignalInternal(
  sdp: string, kind: 'offer' | 'answer',
): { packed: PackedSignal | null; reason: SignalFallbackReason | null } {
  const fail = (reason: SignalFallbackReason) => ({ packed: null, reason });
  const lines = sdp.split(/\r\n|\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  // applicationセクションを特定する（他m行があってもその区画だけ見る。
  // 旧Safari形式 m=application 9 DTLS/SCTP 5000 も受け付ける）
  const mIndex = lines.findIndex((l) => l.startsWith('m=application'));
  if (mIndex < 0) return fail('no-application-mline');
  const mParts = lines[mIndex].split(/\s+/);
  if (!(mParts[2] ?? '').toUpperCase().includes('SCTP')) {
    return fail('no-application-mline');
  }
  let sectionEnd = lines.length;
  for (let i = mIndex + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('m=')) { sectionEnd = i; break; }
  }
  const section = lines.slice(mIndex, sectionEnd);
  const session = lines.slice(0, mIndex);
  // 属性はapplication区画を優先し、セッション部（fingerprint等が
  // そちらにある実装）もフォールバックで見る
  const attr = (name: string): string | null => {
    for (const pool of [section, session]) {
      const line = pool.find((l) => l.startsWith(`a=${name}:`));
      if (line) return line.slice(name.length + 3).trim();
    }
    return null;
  };
  let ufrag = attr('ice-ufrag');
  const pwd = attr('ice-pwd');
  if (!ufrag) {
    // 候補行の ufrag 拡張属性から拾える場合がある
    for (const line of section) {
      const m = /\bufrag\s+(\S+)/.exec(line);
      if (line.startsWith('a=candidate:') && m) { ufrag = m[1]; break; }
    }
  }
  if (!ufrag || !pwd || !isAsciiToken(ufrag) || !isAsciiToken(pwd)) {
    return fail('ice-credentials');
  }
  const fingerprintText = attr('fingerprint');
  const fpMatch = fingerprintText
    ? /^sha-256\s+([0-9A-Fa-f:]+)$/i.exec(fingerprintText)
    : null;
  const fpHex = fpMatch ? fpMatch[1].replace(/:/g, '') : '';
  if (fpHex.length !== 64) return fail('fingerprint');
  const fingerprint: number[] = [];
  for (let i = 0; i < 64; i += 2) fingerprint.push(parseInt(fpHex.slice(i, i + 2), 16));
  // setupが無い/未知の値はkindから補う（offer=actpass、answer=active）
  const setupText = (attr('setup') ?? '').toLowerCase();
  const setup = (SETUP_VALUES as readonly string[]).includes(setupText)
    ? setupText as PackedSignal['setup']
    : (kind === 'answer' ? 'active' : 'actpass');
  const midText = attr('mid') ?? '0';
  const mid = isAsciiToken(midText) ? midText : '0';
  // sctp-port: a=sctp-port / m行fmt数値（旧Safari）/ a=sctpmap の順で拾う
  const portOf = (text: string | null): number | null => {
    const n = text === null ? NaN : Number(text.split(/\s+/)[0]);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
  };
  const sctpPort = portOf(attr('sctp-port'))
    ?? portOf(mParts[3] ?? null)
    ?? portOf(attr('sctpmap'))
    ?? 5000;
  const maxText = attr('max-message-size');
  const maxNum = maxText === null ? 0 : Number(maxText);
  const maxMessageSize = Number.isInteger(maxNum) && maxNum >= 0 && maxNum <= 0x7fffffff
    ? maxNum : 0;

  const candidates: PackedCandidate[] = [];
  const seen = new Set<string>();
  for (const line of section) {
    if (!line.startsWith('a=candidate:')) continue;
    // 解釈できない候補はその候補だけ落とす（全体をv1に落とさない。
    // 未知transport・未知typ・port 0等が1件混じっても他候補で接続できる）
    const tokens = line.slice('a=candidate:'.length).trim().split(/\s+/);
    if (tokens.length < 8 || tokens[6].toLowerCase() !== 'typ') continue;
    const [foundation, componentText, protocolText, priorityText, rawAddress, portText] = tokens;
    const component = Number(componentText);
    if (!Number.isInteger(component) || component !== 1) continue;
    const protocol = protocolText.toLowerCase();
    if (protocol !== 'udp' && protocol !== 'tcp') continue;
    if (!isAsciiToken(foundation)) continue;
    const priorityNum = Number(priorityText);
    if (!Number.isFinite(priorityNum) || priorityNum < 0) continue;
    const priority = Math.min(Math.floor(priorityNum), 0xffffffff);
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    const type = tokens[7].toLowerCase();
    if (!(CANDIDATE_TYPES as readonly string[]).includes(type)) continue;
    let tcpType: PackedCandidate['tcpType'] = null;
    for (let i = 8; i + 1 < tokens.length; i += 1) {
      if (tokens[i] === 'tcptype') {
        const value = tokens[i + 1].toLowerCase();
        if ((TCP_TYPES as readonly string[]).includes(value)) {
          tcpType = value as PackedCandidate['tcpType'];
        }
      }
      // raddr/rport/generation/ufrag/network-id等の拡張は落とす
    }
    if (protocol === 'tcp' && tcpType === null) tcpType = 'passive';
    const address = rawAddress.replace(/^\[(.*)\]$/, '$1');
    const addr = parseCandidateAddress(address);
    if (!addr) continue;
    const candidate: PackedCandidate = {
      foundation, protocol, priority, ...addr, port,
      type: type as PackedCandidate['type'], tcpType,
    };
    const key = JSON.stringify(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate);
  }
  if (candidates.length === 0) return fail('no-usable-candidates');
  // 候補が多すぎる場合は優先度の高い順に255件まで（全体を落とさない）
  const kept = candidates.length > 255
    ? [...candidates].sort((a, b) => b.priority - a.priority).slice(0, 255)
    : candidates;
  return {
    packed: {
      ufrag, pwd, mid, fingerprint, setup, sctpPort, maxMessageSize, candidates: kept,
    },
    reason: null,
  };
}

/** SDPからv2に必要な項目を抽出する。抽出できない場合はnull（v1で発行） */
export function extractPackedSignal(
  sdp: string, kind: 'offer' | 'answer' = 'offer',
): PackedSignal | null {
  return extractPackedSignalInternal(sdp, kind).packed;
}
/** v2抽出が失敗する理由コード（成功時はnull）。開発時の切り分け用 */
export function diagnosePackedSignal(
  sdp: string, kind: 'offer' | 'answer' = 'offer',
): SignalFallbackReason | null {
  return extractPackedSignalInternal(sdp, kind).reason;
}

/** 抽出項目からテンプレートSDPを再構成する（定型行はChrome生成形式に倣う） */
export function buildSdpFromPacked(packed: PackedSignal): string {
  const fingerprint = packed.fingerprint
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(':');
  const lines = [
    'v=0',
    'o=- 0 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${packed.mid}`,
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${packed.ufrag}`,
    `a=ice-pwd:${packed.pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${fingerprint}`,
    `a=setup:${packed.setup}`,
    `a=mid:${packed.mid}`,
    `a=sctp-port:${packed.sctpPort}`,
  ];
  if (packed.maxMessageSize > 0) lines.push(`a=max-message-size:${packed.maxMessageSize}`);
  for (const c of packed.candidates) {
    lines.push(
      `a=candidate:${c.foundation} 1 ${c.protocol} ${c.priority} ` +
      `${formatCandidateAddress(c)} ${c.port} typ ${c.type}` +
      (c.protocol === 'tcp' && c.tcpType ? ` tcptype ${c.tcpType}` : ''),
    );
  }
  lines.push('a=end-of-candidates');
  return lines.join('\r\n') + '\r\n';
}

function packSignalV2(payload: SignalPayload): Uint8Array | null {
  const { packed, reason } = extractPackedSignalInternal(payload.sdp, payload.kind);
  lastSignalFallbackReason = reason;
  if (!packed) {
    // 開発時判別用（UI表示なし）。実機でTIMS1.発行になったらここを見る
    console.debug('[peer] v2短縮抽出失敗のためv1形式で発行:', reason);
    return null;
  }
  const bytes: number[] = [];
  const pushStr = (text: string) => {
    bytes.push(text.length);
    for (let i = 0; i < text.length; i += 1) bytes.push(text.charCodeAt(i));
  };
  const pushU16 = (n: number) => { bytes.push(n >> 8, n & 0xff); };
  const pushU32 = (n: number) => {
    bytes.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  };
  const pushVarint = (n: number) => {
    let rest = n;
    do {
      let byte = rest % 128;
      rest = Math.floor(rest / 128);
      if (rest > 0) byte |= 0x80;
      bytes.push(byte);
    } while (rest > 0);
  };
  // ヘッダ: kind/edition有無・値/hostGuest有無・値/setup
  let header = 0;
  if (payload.kind === 'answer') header |= 0x01;
  if (payload.edition !== undefined) {
    header |= 0x04;
    if (payload.edition === 'comiket') header |= 0x02;
  }
  if (payload.hostGuest !== undefined) {
    header |= 0x08;
    if (payload.hostGuest) header |= 0x10;
  }
  header |= SETUP_VALUES.indexOf(packed.setup) << 5;
  bytes.push(header);
  pushStr(packed.ufrag);
  pushStr(packed.pwd);
  pushStr(packed.mid);
  bytes.push(...packed.fingerprint);
  pushU16(packed.sctpPort);
  pushVarint(packed.maxMessageSize);
  bytes.push(packed.candidates.length);
  for (const c of packed.candidates) {
    let flags = CANDIDATE_TYPES.indexOf(c.type);
    if (c.protocol === 'tcp') flags |= 0x04;
    flags |= c.addrKind << 3;
    if (c.tcpType) flags |= TCP_TYPES.indexOf(c.tcpType) << 5;
    bytes.push(flags);
    pushStr(c.foundation);
    pushU32(c.priority);
    if (c.addrKind === 3) pushStr(c.addrText);
    else bytes.push(...c.addrBytes);
    pushU16(c.port);
  }
  return Uint8Array.from(bytes);
}

function unpackSignalV2(bytes: Uint8Array): SignalPayload {
  let pos = 0;
  const take = (n: number): number[] => {
    if (pos + n > bytes.length) throw new Error('コードの内容が壊れています');
    const slice = [...bytes.subarray(pos, pos + n)];
    pos += n;
    return slice;
  };
  const takeByte = (): number => take(1)[0];
  const takeStr = (): string => {
    const len = takeByte();
    const text = String.fromCharCode(...take(len));
    if (!isAsciiToken(text)) throw new Error('コードの内容が壊れています');
    return text;
  };
  const takeU16 = (): number => { const [a, b] = take(2); return (a << 8) | b; };
  const takeU32 = (): number => {
    const [a, b, c, d] = take(4);
    return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  };
  const takeVarint = (): number => {
    let value = 0;
    let shift = 1;
    for (let i = 0; i < 5; i += 1) {
      const byte = takeByte();
      value += (byte & 0x7f) * shift;
      if (!(byte & 0x80)) return value;
      shift *= 128;
    }
    throw new Error('コードの内容が壊れています');
  };
  const header = takeByte();
  if (header & 0x80) throw new Error('コードの内容が壊れています');
  const kind = header & 0x01 ? 'answer' : 'offer';
  const edition: PeerEdition | undefined = header & 0x04
    ? (header & 0x02 ? 'comiket' : 'local') : undefined;
  const hostGuest: boolean | undefined = header & 0x08 ? Boolean(header & 0x10) : undefined;
  const setup = SETUP_VALUES[(header >> 5) & 0x03];
  const ufrag = takeStr();
  const pwd = takeStr();
  const mid = takeStr();
  const fingerprint = take(32);
  const sctpPort = takeU16();
  const maxMessageSize = takeVarint();
  const candidateCount = takeByte();
  if (candidateCount === 0) throw new Error('コードの内容が壊れています');
  const candidates: PackedCandidate[] = [];
  for (let i = 0; i < candidateCount; i += 1) {
    const flags = takeByte();
    if (flags & 0x80) throw new Error('コードの内容が壊れています');
    const type = CANDIDATE_TYPES[flags & 0x03];
    const protocol = flags & 0x04 ? 'tcp' : 'udp';
    const addrKind = ((flags >> 3) & 0x03) as PackedCandidate['addrKind'];
    const tcpType = protocol === 'tcp' ? TCP_TYPES[(flags >> 5) & 0x03] : null;
    if (protocol === 'tcp' && tcpType === undefined) {
      throw new Error('コードの内容が壊れています');
    }
    const foundation = takeStr();
    const priority = takeU32();
    let addrBytes: number[] = [];
    let addrText = '';
    if (addrKind === 0) addrBytes = take(4);
    else if (addrKind === 1 || addrKind === 2) addrBytes = take(16);
    else addrText = takeStr();
    const port = takeU16();
    candidates.push({
      foundation, protocol, priority, addrKind, addrBytes, addrText, port,
      type, tcpType: tcpType ?? null,
    });
  }
  if (pos !== bytes.length) throw new Error('コードの内容が壊れています');
  const payload: SignalPayload = {
    v: 1, kind,
    sdp: buildSdpFromPacked({
      ufrag, pwd, mid, fingerprint, setup, sctpPort, maxMessageSize, candidates,
    }),
  };
  if (edition !== undefined) payload.edition = edition;
  if (hostGuest !== undefined) payload.hostGuest = hostGuest;
  return payload;
}

export async function encodeSignal(payload: SignalPayload): Promise<string> {
  // v2短縮形式で発行し、抽出できないSDPだけ旧v1形式にフォールバックする
  const packed = packSignalV2(payload);
  if (packed) return CODE_PREFIX_V2 + bytesToBase64Url(packed);
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const gz = await gzip(raw);
  // 'g'=gzip圧縮、'r'=無圧縮（CompressionStreamが無い環境向け）
  return CODE_PREFIX + (gz ? `g${bytesToBase64Url(gz)}` : `r${bytesToBase64Url(raw)}`);
}
export async function decodeSignal(code: string): Promise<SignalPayload> {
  const text = code.trim().replace(/\s+/g, '');
  if (text.startsWith(CODE_PREFIX_V2)) {
    return unpackSignalV2(base64UrlToBytes(text.slice(CODE_PREFIX_V2.length)));
  }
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
/**
 * ICE収集待ちの上限。候補ゼロのまま打ち切って接続できないコードを
 * 発行しないよう、旧3秒から延長する。ただし候補が1件でも入れば
 * 下の猶予で早めに発行するので、通常の体感は旧より速い。
 * 上限まで待つのは候補ゼロ（＝接続不能）の異常系だけ。
 */
export const ICE_GATHER_TIMEOUT_MS = 8000;
/** 最初の候補が入ってから、srflx等の追加候補を待つ猶予 */
export const ICE_CANDIDATE_GRACE_MS = 2500;
/** srflx/relay候補が入ってから残りを待つ猶予（経路の要は揃ったため短く） */
export const ICE_SRFLX_GRACE_MS = 500;
export const NO_ICE_CANDIDATE_MESSAGE =
  '接続候補を取得できませんでした。この端末の回線・ブラウザ設定' +
  '（WebRTCやUDPが遮断されている等）で直接接続できない可能性があります。' +
  '同一Wi-Fi／テザリング等の別の回線に替えるか、ブラウザを替えて、' +
  'もう一度お試しください';

/** SDP中のICE候補行の数 */
export function countIceCandidates(sdp: string): number {
  return sdp.split(/\r\n|\n/).filter((l) => l.startsWith('a=candidate:')).length;
}
/** 候補ゼロのSDPでは接続できないコードになるため、発行前に弾く */
export function assertIceCandidates(sdp: string): void {
  if (countIceCandidates(sdp) === 0) throw new Error(NO_ICE_CANDIDATE_MESSAGE);
}

/**
 * ICE収集待ち。収集完了、または候補が入って猶予を過ぎたら候補数を返す。
 * 上限まで候補ゼロなら0を返し、呼び出し側がエラーにする
 * （接続できないコードは発行しない）。
 */
export function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs = ICE_GATHER_TIMEOUT_MS,
  graceMs = ICE_CANDIDATE_GRACE_MS,
): Promise<number> {
  const seen = new Set<string>();
  const noteSdp = () => {
    for (const line of (pc.localDescription?.sdp ?? '').split(/\r\n|\n/)) {
      if (line.startsWith('a=candidate:')) seen.add(line.slice('a=candidate:'.length));
    }
  };
  noteSdp();
  if (pc.iceGatheringState === 'complete') return Promise.resolve(seen.size);
  return new Promise((resolve) => {
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const hardTimer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(hardTimer);
      if (graceTimer) clearTimeout(graceTimer);
      pc.removeEventListener('icegatheringstatechange', check);
      pc.removeEventListener('icecandidate', onCandidate);
      noteSdp();
      resolve(seen.size);
    }
    function scheduleGrace(ms: number) {
      if (graceTimer) clearTimeout(graceTimer);
      graceTimer = setTimeout(done, ms);
    }
    function onCandidate(e: RTCPeerConnectionIceEvent) {
      if (!e.candidate) { done(); return; } // 収集完了の通知
      const text = e.candidate.candidate;
      const first = seen.size === 0;
      if (text) seen.add(text);
      noteSdp();
      if (/ typ (srflx|relay)( |$)/.test(text)) scheduleGrace(ICE_SRFLX_GRACE_MS);
      else if (first) scheduleGrace(graceMs);
    }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
    pc.addEventListener('icecandidate', onCandidate);
    // リスナー登録前に候補が入っていた場合も猶予で発行する
    if (seen.size > 0) scheduleGrace(graceMs);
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
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
    assertIceCandidates(sdp);
    return await encodeSignal({ v: 1, kind: 'offer', sdp: stripSdp(sdp), edition: THIS_EDITION, hostGuest: hostGuestFlag });
  } catch (e) {
    // 候補ゼロ等で発行できない枠は残さず、同じ画面から再試行できるようにする
    closeHostPeer(id, false);
    throw e;
  }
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
