import { describe, expect, it } from 'vitest';
import {
  TrainEntry,
  WEEKDAY_CHAIN,
  WEEKEND_CHAIN,
  demoTrains,
  effectiveNowSec,
  initialTracker,
  isWeekendDay,
  positionInfo,
  stationIndex,
  stepTracker,
  upcomingStations,
} from './train';
import { stripUndefined } from './types';

const trains = (...entries: Array<[string, number]>): Map<string, TrainEntry> =>
  new Map(entries.map(([code, position_id]) => [code, { train_code: code, position_id }]));

describe('positionInfo（modMasterData.PosMapRaw の規則）', () => {
  it('停車は 3i、駅間は 3i+1/3i+2', () => {
    expect(positionInfo(0)).toEqual({ type: 'station', name: '新宿' });
    expect(positionInfo(3)).toEqual({ type: 'station', name: '南新宿' });
    expect(positionInfo(1)).toEqual({ type: 'segment', fromName: '新宿', toName: '南新宿' });
    expect(positionInfo(2)).toEqual({ type: 'segment', fromName: '新宿', toName: '南新宿' });
    expect(positionInfo(99)).toEqual({ type: 'station', name: '本厚木' });
    expect(positionInfo(138)).toEqual({ type: 'station', name: '小田原' });
    expect(positionInfo(139)).toBeNull();
    expect(positionInfo(-1)).toBeNull();
  });
});

describe('isWeekendDay', () => {
  it('土日と 12/30〜1/1 は土休日扱い', () => {
    expect(isWeekendDay(new Date(2026, 11, 12))).toBe(true); // 土
    expect(isWeekendDay(new Date(2026, 11, 14))).toBe(false); // 月
    expect(isWeekendDay(new Date(2026, 11, 30))).toBe(true); // 水だが年末
    expect(isWeekendDay(new Date(2026, 11, 31))).toBe(true); // 木だが年末
    expect(isWeekendDay(new Date(2027, 0, 1))).toBe(true); // 金だが元日
    expect(isWeekendDay(new Date(2027, 0, 4))).toBe(false); // 月
  });
});

describe('stepTracker（v2 状態機械）', () => {
  it('走行中の営業列車を特定し駅間を表示する（下り）', () => {
    // 土休日 6539 新宿8:05発→本厚木。8:10、新宿〜南新宿間（position 1）
    const s = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6539', 1]), null, 8 * 3600 + 600);
    expect(s.display.kind).toBe('segment');
    expect(s.display.code).toBe('6539');
    expect(s.display.zoneText).toBe('新宿〜南新宿');
    expect(s.display.stationName).toBe('南新宿');
  });

  it('上り列車では駅間を反転する', () => {
    // 土休日 6514 本厚木6:34発→新宿。町田〜玉川学園前間を上り走行
    const pos = stationIndex('玉川学園前') * 3 + 1; // マスタは下り順 玉川学園前→町田
    const s = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6514', pos]), null, 7 * 3600 + 1800);
    expect(s.display.zoneText).toBe('町田〜玉川学園前');
    expect(s.display.stationName).toBe('玉川学園前');
  });

  it('到着見込み15秒前から「まもなく」', () => {
    const now = 8 * 3600 + 600;
    const soon = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6539', 1]), now + 15, now);
    expect(soon.display.kind).toBe('soon');
    expect(soon.display.zoneText).toBe('まもなく南新宿');
    const notYet = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6539', 1]), now + 16, now);
    expect(notYet.display.kind).toBe('segment');
  });

  it('運転時間内に取得できないと取得待ち、1分で回送', () => {
    const dep = WEEKEND_CHAIN[2].depSec; // 6539
    let s = stepTracker(initialTracker(), WEEKEND_CHAIN, new Map(), null, dep + 60);
    expect(s.display.kind).toBe('waiting');
    s = stepTracker(s, WEEKEND_CHAIN, new Map(), null, dep + 60 + 59);
    expect(s.display.kind).toBe('waiting');
    s = stepTracker(s, WEEKEND_CHAIN, new Map(), null, dep + 60 + 60);
    expect(s.display.kind).toBe('deadhead');
  });

  it('対象列車が無い時間帯は回送', () => {
    const s = stepTracker(initialTracker(), WEEKEND_CHAIN, new Map(), null, 3 * 3600);
    expect(s.display.kind).toBe('deadhead');
    expect(s.display.typeName).toBe('回送');
  });

  it('終着到着で折り返し、30秒後に次運用の始発駅表示へ', () => {
    // 6539 本厚木到着（position 99）。次は 6552 本厚木9:50発（長い折り返し）
    let s = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6539', 99]), null, 9 * 3600 + 31 * 60);
    expect(s.display.kind).toBe('station');
    expect(s.display.stationName).toBe('本厚木');
    // 到着+2分以内は到着列車の表示、以降は次発車-2分まで回送
    s = stepTracker(s, WEEKEND_CHAIN, trains(['6539', 99]), null, 9 * 3600 + 34 * 60);
    expect(s.display.kind).toBe('deadhead');
    s = stepTracker(s, WEEKEND_CHAIN, trains(['6552', 99]), null, 9 * 3600 + 49 * 60);
    expect(s.display.kind).toBe('station');
    expect(s.display.code).toBe('6552');
  });

  it('次が回送運用なら列車が消えた時点で回送', () => {
    // 6619 伊勢原到着、次は 9224 回送
    let s = stepTracker(
      initialTracker(), WEEKEND_CHAIN,
      trains(['6619', stationIndex('伊勢原') * 3]), null, 16 * 3600 + 18 * 60,
    );
    expect(s.display.stationName).toBe('伊勢原');
    s = stepTracker(s, WEEKEND_CHAIN, new Map(), null, 16 * 3600 + 20 * 60);
    expect(s.display.kind).toBe('deadhead');
  });

  it('0時跨ぎの平日6702を追跡できる', () => {
    expect(effectiveNowSec(5 * 60, WEEKDAY_CHAIN)).toBe(86400 + 300);
    const s = stepTracker(
      initialTracker(), WEEKDAY_CHAIN,
      trains(['6702', stationIndex('代々木八幡') * 3 + 1]), null, 5 * 60,
    );
    expect(s.display.code).toBe('6702');
    expect(s.display.zoneText).toBe('代々木上原〜代々木八幡');
  });
});

describe('upcomingStations / demoTrains', () => {
  it('進行方向順に駅を並べる', () => {
    const s = stepTracker(initialTracker(), WEEKEND_CHAIN, trains(['6539', 1]), null, 8 * 3600 + 600);
    expect(upcomingStations(s.display, 3)).toEqual(['南新宿', '参宮橋', '代々木八幡']);
  });

  it('デモはダイヤから疑似位置を作る', () => {
    const { trains: t } = demoTrains(WEEKEND_CHAIN, 8 * 3600 + 600);
    expect(t.has('6539')).toBe(true);
  });
});

describe('stripUndefined（未送信キュー詰まり対策）', () => {
  it('undefined プロパティを再帰的に除去する', () => {
    const entry = {
      id: 'x', type: 'reserve', note: undefined,
      counts: { '1000': 1 }, items: [{ name: 'a', note: undefined }],
    };
    expect(stripUndefined(entry)).toEqual({
      id: 'x', type: 'reserve', counts: { '1000': 1 }, items: [{ name: 'a' }],
    });
    expect(JSON.stringify(stripUndefined(entry))).not.toContain('undefined');
  });
});
