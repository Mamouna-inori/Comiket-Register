/**
 * TrainLCDController v2（小田急各駅停車チェーン追跡）の移植。
 *
 * 出典: ~/workspace/goals/real-time-train-position-powerpoint-lcd-playback/
 *   files/TrainLCDController/vba_v2/（modController.bas / modApi.bas /
 *   modMasterData.bas / README_v2.md、2026-12-06 すり合わせ仕様）。
 * チェーン表・駅順・position_id 対応は modMasterData の生成データを
 * そのまま移植した。ダイヤ改正時は WEEKDAY_CHAIN / WEEKEND_CHAIN を
 * 差し替える（depSec/arrSec は 0時からの秒、24時超えは 86400 超）。
 *
 * 直通・優等は対象外。各駅停車チェーンのみを追跡する。
 */

// ---- 駅順（下り順、modMasterData.StationsDownRaw） ----
export const STATIONS_DOWN = [
  '新宿', '南新宿', '参宮橋', '代々木八幡', '代々木上原', '東北沢', '下北沢',
  '世田谷代田', '梅ヶ丘', '豪徳寺', '経堂', '千歳船橋', '祖師ヶ谷大蔵',
  '成城学園前', '喜多見', '狛江', '和泉多摩川', '登戸', '向ヶ丘遊園', '生田',
  '読売ランド前', '百合ヶ丘', '新百合ヶ丘', '柿生', '鶴川', '玉川学園前',
  '町田', '相模大野', '小田急相模原', '相武台前', '座間', '海老名', '厚木',
  '本厚木', '愛甲石田', '伊勢原', '鶴巻温泉', '東海大学前', '秦野', '渋沢',
  '新松田', '開成', '栢山', '富水', '螢田', '足柄', '小田原',
] as const;

export function stationIndex(name: string): number {
  return (STATIONS_DOWN as readonly string[]).indexOf(name);
}

/**
 * position_id の解釈（modMasterData.PosMapRaw の規則）。
 * 駅 i（下り順）: 停車 = 3i、駅間 i→i+1 = 3i+1 / 3i+2（前半/後半は区別しない）。
 */
export type PositionInfo =
  | { type: 'station'; name: string }
  | { type: 'segment'; fromName: string; toName: string };

export function positionInfo(positionId: number): PositionInfo | null {
  if (!Number.isInteger(positionId) || positionId < 0) return null;
  const i = Math.floor(positionId / 3);
  const r = positionId % 3;
  if (r === 0) {
    const name = STATIONS_DOWN[i];
    return name ? { type: 'station', name } : null;
  }
  const fromName = STATIONS_DOWN[i];
  const toName = STATIONS_DOWN[i + 1];
  if (!fromName || !toName) return null;
  return { type: 'segment', fromName, toName };
}

// ---- 運用チェーン（modMasterData.WeekdayChainRaw / WeekendChainRaw） ----
export interface ChainLeg {
  code: string;
  kind: 'P' | 'D'; // P=営業、D=回送
  fromName: string;
  depSec: number;
  toName: string;
  arrSec: number;
}

export const WEEKEND_CHAIN: ChainLeg[] = [
  { code: '9133', kind: 'D', fromName: '海老名', depSec: 22620, toName: '本厚木', arrSec: 22800 },
  { code: '6514', kind: 'P', fromName: '本厚木', depSec: 23640, toName: '新宿', arrSec: 28800 },
  { code: '6539', kind: 'P', fromName: '新宿', depSec: 29100, toName: '本厚木', arrSec: 34260 },
  { code: '6552', kind: 'P', fromName: '本厚木', depSec: 35400, toName: '新宿', arrSec: 40380 },
  { code: '6579', kind: 'P', fromName: '新宿', depSec: 41100, toName: '本厚木', arrSec: 46260 },
  { code: '6592', kind: 'P', fromName: '本厚木', depSec: 47520, toName: '新宿', arrSec: 52800 },
  { code: '6619', kind: 'P', fromName: '新宿', depSec: 53100, toName: '伊勢原', arrSec: 58680 },
  { code: '9224', kind: 'D', fromName: '伊勢原', depSec: 59400, toName: '本厚木', arrSec: 59820 },
  { code: '6634', kind: 'P', fromName: '伊勢原', depSec: 60180, toName: '新宿', arrSec: 65400 },
  { code: '6661', kind: 'P', fromName: '新宿', depSec: 65700, toName: '本厚木', arrSec: 70920 },
  { code: '6674', kind: 'P', fromName: '本厚木', depSec: 71940, toName: '新宿', arrSec: 77400 },
];

export const WEEKDAY_CHAIN: ChainLeg[] = [
  { code: '6535', kind: 'P', fromName: '新宿', depSec: 27060, toName: '本厚木', arrSec: 32460 },
  { code: '6544', kind: 'P', fromName: '本厚木', depSec: 33660, toName: '新宿', arrSec: 39000 },
  { code: '6573', kind: 'P', fromName: '新宿', depSec: 39300, toName: '本厚木', arrSec: 44340 },
  { code: '6584', kind: 'P', fromName: '本厚木', depSec: 45540, toName: '新宿', arrSec: 51000 },
  { code: '6613', kind: 'P', fromName: '新宿', depSec: 51300, toName: '本厚木', arrSec: 56340 },
  { code: '6624', kind: 'P', fromName: '本厚木', depSec: 57480, toName: '新宿', arrSec: 63060 },
  { code: '6653', kind: 'P', fromName: '新宿', depSec: 63300, toName: '本厚木', arrSec: 68700 },
  { code: '6664', kind: 'P', fromName: '本厚木', depSec: 69540, toName: '新宿', arrSec: 74580 },
  { code: '6693', kind: 'P', fromName: '新宿', depSec: 75240, toName: '本厚木', arrSec: 80520 },
  { code: '6702', kind: 'P', fromName: '本厚木', depSec: 81780, toName: '新宿', arrSec: 86940 },
];

/** 土休日判定（modController.IsWeekendDay。祝日判定なし、12/30〜1/1は土休日扱い） */
export function isWeekendDay(date: Date): boolean {
  const wd = date.getDay();
  if (wd === 0 || wd === 6) return true;
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return (m === 12 && d >= 30) || (m === 1 && d === 1);
}

export function chainFor(date: Date): ChainLeg[] {
  return isWeekendDay(date) ? WEEKEND_CHAIN : WEEKDAY_CHAIN;
}

// ---- 追跡状態機械（modController の Poll* 群の移植） ----
export const POLL_INTERVAL_MS = 10_000;
const GRACE_SEC = 60; // 取得できない状態が約1分続いたら回送
const TURNAROUND_SWITCH_SEC = 30; // 折り返し: 終着到着の約30秒後に次運用へ
const LONG_TURNAROUND_GAP_SEC = 300; // 本厚木の長い折り返し（5分以上）
const TURNAROUND_EDGE_SEC = 120; // 長い折り返しの前後2分だけ営業表示
const SOON_SEC = 15; // まもなく: 到着見込みの15秒前から

export interface TrainEntry {
  train_code: string;
  position_id: number | null;
  delay_min?: number | null;
  destination_name?: string | null;
  train_type?: string | null;
  up_down?: string | null;
}

/** 表示状態。zoneText は v2 の状態表示（駅名／駅A〜駅B／まもなく駅名／取得待ち／回送） */
export type DisplayKind =
  | 'waiting' // 取得待ち
  | 'deadhead' // 回送
  | 'station' // 駅停車中（始発待ち・折り返し含む）
  | 'segment' // 駅間走行中
  | 'soon'; // まもなく次駅

export interface TrainDisplay {
  kind: DisplayKind;
  /** 追跡中の列車番号（回送・取得待ちでも対象があれば入る） */
  code: string | null;
  typeName: string; // 各駅停車 / 回送
  destName: string | null;
  fromName: string | null;
  /** 現在駅（停車中）または次駅（走行中） */
  stationName: string | null;
  /** 駅間の前駅（走行中のみ） */
  prevStationName: string | null;
  zoneText: string;
  /** 次運用（次行路表示用） */
  nextLeg: ChainLeg | null;
  delayMin: number | null;
}

type MachineState = 'none' | 'running' | 'turnaround' | 'deadhead' | 'waiting';

export interface TrackerState {
  state: MachineState;
  legIndex: number; // -1 = なし
  arrivedAt: number; // 終着到着時刻（秒）
  absentSince: number; // 列車が取得できない開始時刻（秒）、-1 = 取得できている
  display: TrainDisplay;
}

const WAITING_DISPLAY: TrainDisplay = {
  kind: 'waiting', code: null, typeName: '各駅停車', destName: null,
  fromName: null, stationName: null, prevStationName: null,
  zoneText: '取得待ち', nextLeg: null, delayMin: null,
};

export function initialTracker(): TrackerState {
  return { state: 'none', legIndex: -1, arrivedAt: -1, absentSince: -1, display: WAITING_DISPLAY };
}

/** 0時跨ぎ補正（modController.EffNow） */
export function effectiveNowSec(nowSec: number, legs: ChainLeg[]): number {
  if (nowSec < 43200 && legs.length > 0 && legs[legs.length - 1].arrSec > 86400) {
    return nowSec + 86400;
  }
  return nowSec;
}

function isLongHonAtsugiTurn(arrLeg: ChainLeg | null, depLeg: ChainLeg | null): boolean {
  if (!arrLeg || !depLeg) return false;
  if (arrLeg.toName !== '本厚木' || depLeg.fromName !== '本厚木') return false;
  if (depLeg.kind !== 'P') return false;
  return depLeg.depSec - arrLeg.arrSec >= LONG_TURNAROUND_GAP_SEC;
}

function legDisplay(
  leg: ChainLeg | null,
  kind: DisplayKind,
  zoneText: string,
  extra: Partial<TrainDisplay> = {},
): TrainDisplay {
  return {
    kind,
    code: leg?.code ?? null,
    typeName: kind === 'deadhead' || leg?.kind === 'D' ? '回送' : '各駅停車',
    destName: leg?.toName ?? null,
    fromName: leg?.fromName ?? null,
    stationName: null,
    prevStationName: null,
    zoneText,
    nextLeg: null,
    delayMin: null,
    ...extra,
  };
}

/**
 * 1回分のポーリング結果を状態機械へ入れる（modController.Poll 相当）。
 * trains は train_code → entry。etaSec は次駅到着見込み（0時からの秒、
 * 不明なら null）。取得失敗時はこの関数を呼ばず、表示だけ取得待ちに落とす。
 */
export function stepTracker(
  prev: TrackerState,
  legs: ChainLeg[],
  trains: ReadonlyMap<string, TrainEntry>,
  etaSec: number | null,
  nowSecRaw: number,
): TrackerState {
  const nowS = effectiveNowSec(nowSecRaw, legs);
  const s: TrackerState = { ...prev };
  const legAt = (i: number): ChainLeg | null => (i >= 0 && i < legs.length ? legs[i] : null);
  const nextOf = (i: number): ChainLeg | null => legAt(i + 1);

  const showDeadhead = (leg: ChainLeg | null) => {
    s.display = legDisplay(leg, 'deadhead', '回送', { nextLeg: leg ? nextOf(legs.indexOf(leg)) : null });
  };

  const pollRunning = (): void => {
    const leg = legAt(s.legIndex);
    if (!leg) { s.state = 'none'; return; }
    const entry = trains.get(leg.code);
    if (!entry) {
      if (nowS < leg.depSec) return; // 出発前は不在判定しない
      if (s.absentSince < 0) s.absentSince = nowS;
      const nLeg = nextOf(s.legIndex);
      if (nLeg && nLeg.kind === 'D') {
        s.legIndex += 1;
        s.state = 'deadhead';
        s.absentSince = -1;
        showDeadhead(nLeg);
        return;
      }
      if (nowS - s.absentSince >= GRACE_SEC) {
        s.state = 'deadhead';
        s.absentSince = -1;
        showDeadhead(leg);
      }
      return;
    }
    s.absentSince = -1;
    if (entry.position_id == null) return;
    const info = positionInfo(entry.position_id);
    if (!info) return;
    const delayMin = entry.delay_min ?? null;
    if (info.type === 'station') {
      const stName = info.name;
      if (stName === leg.toName) {
        s.state = 'turnaround';
        s.arrivedAt = nowS;
        s.display = legDisplay(leg, 'station', stName, {
          stationName: stName, nextLeg: nextOf(s.legIndex), delayMin,
        });
        return;
      }
      // 本厚木の長い折り返し直後、始発駅にいる場合の窓判定
      if (stName === leg.fromName && nowS < leg.depSec) {
        const pLeg = legAt(s.legIndex - 1);
        if (isLongHonAtsugiTurn(pLeg, leg) && pLeg) {
          if (nowS < pLeg.arrSec + TURNAROUND_EDGE_SEC) {
            s.display = legDisplay(pLeg, 'station', pLeg.toName, {
              stationName: pLeg.toName, nextLeg: leg, delayMin,
            });
            return;
          }
          if (nowS < leg.depSec - TURNAROUND_EDGE_SEC) {
            showDeadhead(leg);
            return;
          }
        }
      }
      s.display = legDisplay(leg, 'station', stName, {
        stationName: stName, nextLeg: nextOf(s.legIndex), delayMin,
      });
    } else {
      // 駅間。マスタの from/to は下り順なので上り列車では反転する
      const down = stationIndex(leg.fromName) <= stationIndex(leg.toName);
      const travelFrom = down ? info.fromName : info.toName;
      const travelTo = down ? info.toName : info.fromName;
      if (etaSec != null && etaSec > 0 && nowS >= etaSec - SOON_SEC) {
        s.display = legDisplay(leg, 'soon', `まもなく${travelTo}`, {
          stationName: travelTo, prevStationName: travelFrom,
          nextLeg: nextOf(s.legIndex), delayMin,
        });
      } else {
        s.display = legDisplay(leg, 'segment', `${travelFrom}〜${travelTo}`, {
          stationName: travelTo, prevStationName: travelFrom,
          nextLeg: nextOf(s.legIndex), delayMin,
        });
      }
    }
  };

  const pollIdentify = (): void => {
    // 1) 実際に走っている営業列車を優先
    let best = -1;
    legs.forEach((leg, i) => {
      if (leg.kind !== 'P' || !trains.has(leg.code)) return;
      if (leg.depSec <= nowS) {
        if (best < 0 || leg.depSec > legs[best].depSec) best = i;
      } else if (best < 0) {
        best = i;
      }
    });
    if (best >= 0) {
      s.legIndex = best;
      s.state = 'running';
      s.absentSince = -1;
      pollRunning();
      return;
    }
    // 2) 営業列車の運転時間内だが取得できない → 取得待ち（猶予後に回送）
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.kind === 'P' && nowS >= leg.depSec && nowS <= leg.arrSec) {
        s.legIndex = i;
        s.state = 'waiting';
        s.absentSince = nowS;
        s.display = legDisplay(leg, 'waiting', '取得待ち', { nextLeg: nextOf(i) });
        return;
      }
    }
    // 3) 営業→営業の折り返し間 → 次運用の始発駅表示
    for (let i = 0; i + 1 < legs.length; i++) {
      const a = legs[i];
      const b = legs[i + 1];
      if (a.kind === 'P' && b.kind === 'P' && nowS > a.arrSec && nowS < b.depSec) {
        s.legIndex = i + 1;
        if (
          isLongHonAtsugiTurn(a, b) &&
          nowS >= a.arrSec + TURNAROUND_EDGE_SEC &&
          nowS < b.depSec - TURNAROUND_EDGE_SEC
        ) {
          showDeadhead(b);
          return;
        }
        s.display = legDisplay(b, 'station', b.fromName, {
          stationName: b.fromName, nextLeg: nextOf(i + 1),
        });
        return;
      }
    }
    // 4) それ以外は回送
    s.state = 'deadhead';
    showDeadhead(legAt(s.legIndex));
  };

  const pollWaiting = (): void => {
    const leg = legAt(s.legIndex);
    if (!leg) { s.state = 'none'; return; }
    if (trains.has(leg.code)) {
      s.state = 'running';
      s.absentSince = -1;
      pollRunning();
      return;
    }
    if (nowS - s.absentSince >= GRACE_SEC) {
      s.state = 'deadhead';
      showDeadhead(leg);
    }
  };

  const pollTurnaround = (): void => {
    const leg = legAt(s.legIndex);
    if (!leg) { s.state = 'none'; return; }
    const nLeg = nextOf(s.legIndex);
    if (!nLeg) {
      if (nowS >= s.arrivedAt + TURNAROUND_SWITCH_SEC) {
        s.state = 'deadhead';
        showDeadhead(leg);
      } else {
        s.display = legDisplay(leg, 'station', leg.toName, { stationName: leg.toName });
      }
      return;
    }
    if (nLeg.kind === 'P') {
      if (isLongHonAtsugiTurn(leg, nLeg)) {
        if (nowS < leg.arrSec + TURNAROUND_EDGE_SEC) {
          s.display = legDisplay(leg, 'station', leg.toName, {
            stationName: leg.toName, nextLeg: nLeg,
          });
        } else if (nowS < nLeg.depSec - TURNAROUND_EDGE_SEC) {
          showDeadhead(nLeg);
        } else {
          s.legIndex += 1;
          s.state = 'running';
          s.absentSince = -1;
          s.display = legDisplay(nLeg, 'station', nLeg.fromName, {
            stationName: nLeg.fromName, nextLeg: nextOf(s.legIndex),
          });
        }
      } else if (nowS >= s.arrivedAt + TURNAROUND_SWITCH_SEC) {
        s.legIndex += 1;
        s.state = 'running';
        s.absentSince = -1;
        s.display = legDisplay(nLeg, 'station', nLeg.fromName, {
          stationName: nLeg.fromName, nextLeg: nextOf(s.legIndex),
        });
      } else {
        s.display = legDisplay(leg, 'station', leg.toName, {
          stationName: leg.toName, nextLeg: nLeg,
        });
      }
    } else {
      // 次が回送: 列車が /trains から消えたら回送表示
      if (!trains.has(leg.code)) {
        s.legIndex += 1;
        s.state = 'deadhead';
        showDeadhead(nLeg);
      } else {
        s.display = legDisplay(leg, 'station', leg.toName, {
          stationName: leg.toName, nextLeg: nLeg,
        });
      }
    }
  };

  const pollDeadhead = (): void => {
    showDeadhead(legAt(s.legIndex));
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.kind === 'P' && leg.arrSec >= nowS && trains.has(leg.code)) {
        s.legIndex = i;
        s.state = 'running';
        s.absentSince = -1;
        pollRunning();
        return;
      }
    }
  };

  switch (s.state) {
    case 'none': pollIdentify(); break;
    case 'running': pollRunning(); break;
    case 'turnaround': pollTurnaround(); break;
    case 'deadhead': pollDeadhead(); break;
    case 'waiting': pollWaiting(); break;
  }
  return s;
}

/** 時刻表パネル用: 現在位置から先の停車駅列（進行方向順、最大 count 駅） */
export function upcomingStations(display: TrainDisplay, count: number): string[] {
  if (!display.destName) return [];
  const destIdx = stationIndex(display.destName);
  const curName = display.stationName ?? display.fromName;
  if (destIdx < 0 || !curName) return [];
  const curIdx = stationIndex(curName);
  if (curIdx < 0) return [];
  const dir = destIdx >= curIdx ? 1 : -1;
  const out: string[] = [];
  for (let i = curIdx; dir > 0 ? i <= destIdx : i >= destIdx; i += dir) {
    out.push(STATIONS_DOWN[i]);
    if (out.length >= count) break;
  }
  return out;
}

export function secToHHMM(sec: number): string {
  const s = ((sec % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
}

/**
 * デモモード用シミュレーション: ダイヤ時刻から位置を線形補間した
 * 疑似 /trains 応答を作る（本番APIには接続しない）。
 */
export function demoTrains(
  legs: ChainLeg[],
  nowSecRaw: number,
): { trains: Map<string, TrainEntry>; etaSec: number | null } {
  const nowS = effectiveNowSec(nowSecRaw, legs);
  const trains = new Map<string, TrainEntry>();
  const leg = legs.find((l) => l.kind === 'P' && nowS >= l.depSec - 120 && nowS <= l.arrSec);
  if (!leg) return { trains, etaSec: null };
  const fromIdx = stationIndex(leg.fromName);
  const toIdx = stationIndex(leg.toName);
  const span = Math.abs(toIdx - fromIdx);
  const frac = Math.min(1, Math.max(0, (nowS - leg.depSec) / (leg.arrSec - leg.depSec)));
  const posFloat = fromIdx + (toIdx - fromIdx) * frac;
  const positionId = Math.round(posFloat * 3);
  const dir = toIdx >= fromIdx ? 1 : -1;
  const nextIdx = dir > 0 ? Math.ceil(posFloat + 0.001) : Math.floor(posFloat - 0.001);
  const etaSec =
    span > 0
      ? Math.round(leg.depSec + ((nextIdx - fromIdx) / (toIdx - fromIdx)) * (leg.arrSec - leg.depSec))
      : null;
  trains.set(leg.code, {
    train_code: leg.code,
    position_id: positionId,
    delay_min: 0,
    destination_name: leg.toName,
    train_type: '各駅停車',
  });
  return { trains, etaSec };
}
