import { describe, expect, it } from 'vitest';
import {
  ChunkReassembler, answerRejection, chunkMessage, decodeSignal, diagnosePackedSignal,
  assertIceCandidates, countIceCandidates, encodeSignal,
  getLastSignalFallbackReason, stripSdp, waitForIceGathering,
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
  // Chrome生成形式に倣った実SDPサンプル（DataChannelのみ）
  const chromeSdp = (candidates: string[], setup = 'actpass') => [
    'v=0',
    'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=extmap-allow-mixed',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:AbC1',
    'a=ice-pwd:abcdefghijklmnopqrstuv',
    'a=ice-options:trickle',
    'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:' +
      '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
    `a=setup:${setup}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...candidates,
    'a=end-of-candidates',
    '',
  ].join('\r\n');
  const hostV4 = 'a=candidate:1 1 udp 2113937151 192.168.1.10 51234 typ host generation 0 network-id 1';
  const hostMdns = 'a=candidate:842163049 1 udp 1677729535 ' +
    '1234abcd-1234-4abc-8def-1234567890ab.local 51235 typ host generation 0 network-id 1';
  const hostTcp = 'a=candidate:842163050 1 tcp 1518280447 ' +
    '1234abcd-1234-4abc-8def-1234567890ab.local 9 typ host tcptype passive generation 0 network-id 1';
  const srflx = 'a=candidate:2 1 udp 1677729535 203.0.113.5 51236 typ srflx ' +
    'raddr 192.168.1.10 rport 51234 generation 0 network-id 1';
  const hostV6 = 'a=candidate:3 1 udp 2113937151 2401:db8:0:0:0:0:0:1 51237 typ host generation 0 network-id 2';

  it('v2短縮コード: 実SDPの必須項目が往復し、定型行は再構成される', async () => {
    const sdp = chromeSdp([hostMdns, hostTcp, hostV4, srflx, hostV6]);
    const code = await encodeSignal(
      { v: 1, kind: 'offer', sdp: stripSdp(sdp), edition: 'local', hostGuest: true });
    expect(code.startsWith('TIMS2.')).toBe(true);
    const decoded = await decodeSignal(code);
    expect(decoded.kind).toBe('offer');
    expect(decoded.edition).toBe('local');
    expect(decoded.hostGuest).toBe(true);
    for (const line of [
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=ice-ufrag:AbC1',
      'a=ice-pwd:abcdefghijklmnopqrstuv',
      'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:' +
        '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
      'a=setup:actpass',
      'a=mid:0',
      'a=sctp-port:5000',
      'a=max-message-size:262144',
      'a=candidate:842163049 1 udp 1677729535 ' +
        '1234abcd-1234-4abc-8def-1234567890ab.local 51235 typ host',
      'a=candidate:842163050 1 tcp 1518280447 ' +
        '1234abcd-1234-4abc-8def-1234567890ab.local 9 typ host tcptype passive',
      'a=candidate:1 1 udp 2113937151 192.168.1.10 51234 typ host',
      // srflxのraddr/rportは落とす（接続判定に不要）
      'a=candidate:2 1 udp 1677729535 203.0.113.5 51236 typ srflx',
      'a=candidate:3 1 udp 2113937151 2401:db8::1 51237 typ host',
    ]) {
      expect(decoded.sdp).toContain(line);
    }
    expect(decoded.sdp).not.toContain('raddr');
    // answer（setup:active）も往復する
    const answer = await decodeSignal(await encodeSignal({
      v: 1, kind: 'answer', sdp: stripSdp(chromeSdp([hostV4], 'active')), edition: 'local',
    }));
    expect(answer.kind).toBe('answer');
    expect(answer.sdp).toContain('a=setup:active');
  });
  it('v2短縮コード: 候補数別のコード長（旧450〜1000文字から大幅短縮）', async () => {
    const lengths: Record<string, number> = {};
    const cases: Record<string, string[]> = {
      'host1': [hostV4],
      'host+srflx': [hostV4, srflx],
      'mdns+tcp+srflx': [hostMdns, hostTcp, srflx],
      '5候補': [hostMdns, hostTcp, hostV4, srflx, hostV6],
    };
    for (const [name, candidates] of Object.entries(cases)) {
      const code = await encodeSignal({
        v: 1, kind: 'offer', sdp: stripSdp(chromeSdp(candidates)), edition: 'local',
      });
      expect(code.startsWith('TIMS2.')).toBe(true);
      lengths[name] = code.length;
    }
    // 実測値（2026-12-13）: host1=116, host+srflx=133,
    // mdns+tcp+srflx=203, 5候補=254。余裕を持たせた上限で固定する
    expect(lengths['host1']).toBeLessThanOrEqual(120);
    expect(lengths['host+srflx']).toBeLessThanOrEqual(140);
    expect(lengths['mdns+tcp+srflx']).toBeLessThanOrEqual(210);
    expect(lengths['5候補']).toBeLessThanOrEqual(260);
  });
  it('v2短縮コード: 重複候補とcomponent 2は落とし、経路は保持する', async () => {
    const rtcp = 'a=candidate:1 2 udp 2113937150 192.168.1.10 51238 typ host generation 0';
    const decoded = await decodeSignal(await encodeSignal({
      v: 1, kind: 'offer',
      sdp: stripSdp(chromeSdp([hostV4, hostV4, rtcp, srflx])), edition: 'local',
    }));
    expect(decoded.sdp.match(/a=candidate:/g)).toHaveLength(2);
    expect(decoded.sdp).toContain('typ srflx');
  });
  it('旧v1コード（gzip/無圧縮とも）が読める', async () => {
    const payload = { v: 1, kind: 'offer', sdp: 'v=0\r\n', edition: 'local', hostGuest: false };
    const raw = new TextEncoder().encode(JSON.stringify(payload));
    const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(await decodeSignal(`TIMS1.r${b64url(raw)}`)).toEqual(payload);
    const gzStream = new Blob([raw as BlobPart]).stream()
      .pipeThrough(new CompressionStream('gzip'));
    const gz = new Uint8Array(await new Response(gzStream).arrayBuffer());
    expect(await decodeSignal(`TIMS1.g${b64url(gz)}`)).toEqual(payload);
  });
  it('抽出できないSDPはv1形式で発行する（フォールバック）', async () => {
    // sha-256以外のfingerprint
    const sha384 = chromeSdp([hostV4]).replace('sha-256', 'sha-384');
    const code1 = await encodeSignal({ v: 1, kind: 'offer', sdp: sha384, edition: 'local' });
    expect(code1.startsWith('TIMS1.')).toBe(true);
    expect((await decodeSignal(code1)).sdp).toBe(sha384);
    // 候補なし
    const noCandidates = chromeSdp([]);
    const code2 = await encodeSignal({ v: 1, kind: 'offer', sdp: noCandidates });
    expect(code2.startsWith('TIMS1.')).toBe(true);
    expect((await decodeSignal(code2)).sdp).toBe(noCandidates);
  });
  it('v2短縮コード: 実ブラウザSDPの揺れを吸収する', async () => {
    const fp = '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:' +
      '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF';
    const cases: Record<string, { sdp: string; kind: 'offer' | 'answer'; contains: string[] }> = {
      // Chrome実形: 候補拡張に ufrag / network-cost が付く
      'chrome拡張属性': {
        kind: 'offer',
        sdp: chromeSdp([
          'a=candidate:2645675351 1 udp 2113937151 192.168.1.10 51234 typ host ' +
            'generation 0 ufrag AbC1 network-id 1 network-cost 10',
          'a=candidate:2645675351 1 udp 1677729535 203.0.113.5 51236 typ srflx ' +
            'raddr 192.168.1.10 rport 51234 generation 0 ufrag AbC1 network-id 1',
          'a=candidate:2645675352 1 tcp 1518280447 192.168.1.10 9 typ host ' +
            'tcptype passive generation 0 ufrag AbC1 network-id 1',
        ]),
        contains: ['typ host', 'typ srflx', 'tcptype passive'],
      },
      // Firefox形: UDP大文字、foundation小さい数値、a=sendrecv付き
      'firefox': {
        kind: 'offer',
        sdp: [
          'v=0', 'o=mozilla...THIS_IS_SDPARTA-99.0 123456 0 IN IP4 0.0.0.0', 's=-', 't=0 0',
          'a=fingerprint:sha-256 ' + fp,
          'a=group:BUNDLE 0', 'a=ice-options:trickle', 'a=msid-semantic:WMS *',
          'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
          'a=sendrecv', 'a=ice-ufrag:abcd1234', 'a=ice-pwd:abcdefghijklmnopqrstuvwx',
          'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144',
          'a=candidate:0 1 UDP 2122252543 192.168.1.20 54321 typ host',
          'a=candidate:1 1 UDP 2122252542 2401:db8::2 54322 typ host',
          '',
        ].join('\r\n'),
        contains: ['a=ice-ufrag:abcd1234', 'a=candidate:0 1 udp', '2401:db8::2'],
      },
      // 旧Safari形: m行fmtが数値ポート、a=sctpmap、sctp-port/max-message-size無し
      '旧safari': {
        kind: 'offer',
        sdp: [
          'v=0', 'o=- 123456 2 IN IP4 127.0.0.1', 's=-', 't=0 0',
          'a=group:BUNDLE 0', 'a=msid-semantic: WMS',
          'm=application 9 DTLS/SCTP 5000', 'c=IN IP4 0.0.0.0',
          'a=ice-ufrag:AbC1', 'a=ice-pwd:abcdefghijklmnopqrstuv',
          'a=fingerprint:sha-256 ' + fp, 'a=setup:actpass', 'a=mid:0',
          'a=sctpmap:5000 webrtc-datachannel 1024',
          'a=candidate:1 1 udp 2113937151 192.168.1.30 51234 typ host generation 0 network-id 1',
          '',
        ].join('\r\n'),
        contains: ['a=sctp-port:5000', 'typ host'],
      },
      // fingerprint小文字hex＋setup欠落（answerはactiveで補う）
      '小文字fp・setup無しanswer': {
        kind: 'answer',
        sdp: chromeSdp([hostV4]).replace(fp, fp.toLowerCase())
          .replace('a=setup:actpass\r\n', ''),
        contains: ['a=setup:active', 'a=fingerprint:sha-256 ' + fp],
      },
      // 未知transport/typ・port 0 の候補が混じっても他候補でv2発行
      '未知候補混在': {
        kind: 'offer',
        sdp: chromeSdp([
          'a=candidate:9 1 tls 100 203.0.113.9 443 typ relay generation 0',
          'a=candidate:10 1 udp 100 192.168.1.10 0 typ host generation 0',
          'a=candidate:11 1 udp 100 192.168.1.10 51234 typ unknown generation 0',
          hostV4, srflx,
        ]),
        contains: ['typ host', 'typ srflx'],
      },
      // TCP候補にtcptypeが無ければpassiveで補う
      'tcptype無しtcp': {
        kind: 'offer',
        sdp: chromeSdp([
          'a=candidate:5 1 tcp 1518280447 192.168.1.10 9 typ host generation 0 network-id 1',
        ]),
        contains: ['tcptype passive'],
      },
    };
    for (const [name, { sdp, kind, contains }] of Object.entries(cases)) {
      const code = await encodeSignal({ v: 1, kind, sdp: stripSdp(sdp), edition: 'local' });
      expect(code.startsWith('TIMS2.'), name).toBe(true);
      expect(getLastSignalFallbackReason(), name).toBeNull();
      const decoded = await decodeSignal(code);
      for (const text of contains) expect(decoded.sdp, name).toContain(text);
    }
  });
  it('v2フォールバック理由コードが判別できる', async () => {
    const sha384 = chromeSdp([hostV4]).replace('sha-256', 'sha-384');
    expect(diagnosePackedSignal(sha384)).toBe('fingerprint');
    expect(diagnosePackedSignal(chromeSdp([]))).toBe('no-usable-candidates');
    expect(diagnosePackedSignal('v=0\r\n')).toBe('no-application-mline');
    expect(diagnosePackedSignal(chromeSdp([hostV4]))).toBeNull();
    const code = await encodeSignal({ v: 1, kind: 'offer', sdp: sha384 });
    expect(code.startsWith('TIMS1.')).toBe(true);
    expect(getLastSignalFallbackReason()).toBe('fingerprint');
  });
  it('壊れたv2コードはエラー', async () => {
    const code = await encodeSignal({
      v: 1, kind: 'offer', sdp: stripSdp(chromeSdp([hostV4])), edition: 'local',
    });
    await expect(decodeSignal(code.slice(0, -4))).rejects.toThrow();
    await expect(decodeSignal('TIMS2.!!!!')).rejects.toThrow();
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
  it('スナップショットはローカル版LocalDb互換形式（固定4モード入り）', () => {
    const snap = getDbSnapshot();
    expect(snap.version).toBe(2);
    expect(snap.modes.map((m) => m.id)).toEqual(['maku', 'yakiri', 'yakiri-kansai', 'hasshahyo']);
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

describe('ICE候補ゼロではコードを発行しない', () => {
  const candSdp = [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:AbC1', 'a=ice-pwd:abcdefghijklmnopqrstuv',
    'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'),
    'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144',
    'a=candidate:1 1 udp 2113937151 192.168.1.10 51234 typ host generation 0',
    '',
  ].join('\r\n');
  class FakePc extends EventTarget {
    iceGatheringState = 'gathering';
    localDescription: { sdp: string } | null = null;
    emitCandidate(candidate: string | null) {
      const e = new Event('icecandidate') as Event & { candidate: unknown };
      e.candidate = candidate === null ? null : { candidate };
      this.dispatchEvent(e);
    }
  }
  const asPc = (pc: FakePc) => pc as unknown as RTCPeerConnection;

  it('候補ゼロのSDPは発行前にエラーになる', () => {
    expect(countIceCandidates('v=0\r\na=ice-ufrag:AbC1\r\n')).toBe(0);
    expect(() => assertIceCandidates('v=0\r\n')).toThrow('接続候補を取得できませんでした');
    expect(() => assertIceCandidates(candSdp)).not.toThrow();
  });
  it('候補ありならv2短縮コードになる', async () => {
    const code = await encodeSignal({ v: 1, kind: 'offer', sdp: stripSdp(candSdp) });
    expect(code.startsWith('TIMS2.')).toBe(true);
  });
  it('上限まで候補ゼロなら0を返す（呼び出し側でエラー）', async () => {
    const pc = new FakePc();
    await expect(waitForIceGathering(asPc(pc), 60, 20)).resolves.toBe(0);
  });
  it('候補が入れば猶予後に上限を待たず返す', async () => {
    const pc = new FakePc();
    const started = Date.now();
    const waiting = waitForIceGathering(asPc(pc), 5000, 40);
    pc.emitCandidate('candidate:1 1 udp 2113937151 192.168.1.10 51234 typ host');
    await expect(waiting).resolves.toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });
  it('収集完了通知で即返す／完了済みSDPの候補を数える', async () => {
    const pc = new FakePc();
    const waiting = waitForIceGathering(asPc(pc), 5000, 40);
    pc.emitCandidate('candidate:1 1 udp 2113937151 192.168.1.10 51234 typ host');
    pc.emitCandidate(null);
    await expect(waiting).resolves.toBe(1);
    const done = new FakePc();
    done.iceGatheringState = 'complete';
    done.localDescription = { sdp: candSdp };
    await expect(waitForIceGathering(asPc(done), 5000, 40)).resolves.toBe(1);
  });
});
