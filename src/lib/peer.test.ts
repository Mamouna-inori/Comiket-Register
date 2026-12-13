import { describe, expect, it } from 'vitest';
import {
  ChunkReassembler, answerRejection, chunkMessage, decodeSignal, encodeSignal, stripSdp,
} from './peer';
import { applyRemoteOp, getDbSnapshot } from './store';

describe('シグナリングコード符号化（ローカル版と共通形式）', () => {
  it('offer/answerと版識別が往復する', async () => {
    for (const kind of ['offer', 'answer'] as const) {
      const sdp = 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n'.repeat(8);
      const code = await encodeSignal({ v: 1, kind, sdp, edition: 'comiket' });
      expect(code.startsWith('TIMS1.')).toBe(true);
      expect(await decodeSignal(code)).toEqual({ v: 1, kind, sdp, edition: 'comiket' });
    }
  });
  it('コミケ版子機の逆接続だけ弾き、ローカル版・旧コードは受け付ける', async () => {
    const comiket = await decodeSignal(
      await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0', edition: 'comiket' }));
    expect(answerRejection(comiket)).toContain('コミケ版は子機になれません');
    const local = await decodeSignal(
      await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0', edition: 'local' }));
    expect(answerRejection(local)).toBeNull();
    const legacy = await decodeSignal(await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0' }));
    expect(answerRejection(legacy)).toBeNull();
  });
  it('stripSdpは不要行だけ落とす', () => {
    const sdp = [
      'v=0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=ice-ufrag:abcd', 'a=candidate:1 1 udp 1 192.168.0.10 50000 typ host', '',
    ].join('\r\n');
    const stripped = stripSdp(sdp);
    expect(stripped).not.toContain('group:BUNDLE');
    expect(stripped).toContain('a=candidate:1 1 udp');
  });
  it('形式違いはエラー', async () => {
    await expect(decodeSignal('hello')).rejects.toThrow();
  });
});

describe('メッセージ分割', () => {
  it('大きいスナップショットが分割・再構成できる', () => {
    const text = JSON.stringify({ db: 'あ'.repeat(100000) });
    const parts = chunkMessage('m1', text);
    const r = new ChunkReassembler();
    let out: string | null = null;
    for (const part of [...parts].reverse()) out = r.push(part) ?? out;
    expect(out).toBe(text);
  });
});

describe('親機スナップショットと操作適用', () => {
  it('スナップショットはローカル版LocalDb互換形式（固定3モード入り）', () => {
    const snap = getDbSnapshot();
    expect(snap.version).toBe(2);
    expect(snap.modes.map((m) => m.id)).toEqual(['maku', 'yakiri', 'yakiri-kansai']);
    expect(snap.modes[0].label).toContain('まく');
    // 未読込でも初期ユーザーが補われ、子機の初期選択が使える
    expect(Object.values(snap.users.maku).map((u) => u.name)).toContain('まもうな');
    expect(snap.sharedItems).toBeTypeOf('object');
  });
  it('モード追加・未知モード・非デモのデモ初期化は理由付きで弾く', async () => {
    await expect(applyRemoteOp({ kind: 'addMode', name: '新モード', id: 'mode-x' }))
      .rejects.toThrow('モードを追加できません');
    await expect(applyRemoteOp({
      kind: 'writeUser', mode: 'mode-x',
      user: {
        id: 'u1', name: '誰か', sortOrder: 0, createdAt: 1, updatedAt: 1, updatedBy: '誰か',
      },
    })).rejects.toThrow('コミケ版に無いモード');
    await expect(applyRemoteOp({ kind: 'resetDemo' }))
      .rejects.toThrow('デモ初期化');
  });
});

describe('親機ゲスト識別', () => {
  it('hostGuestが接続コードを往復する（子機ゲスト固定用）', async () => {
    const offer = await decodeSignal(await encodeSignal(
      { v: 1, kind: 'offer', sdp: 'v=0', hostGuest: true }));
    expect(offer.hostGuest).toBe(true);
    const legacy = await decodeSignal(await encodeSignal(
      { v: 1, kind: 'offer', sdp: 'v=0' }));
    expect(legacy.hostGuest).toBeUndefined();
  });
});
