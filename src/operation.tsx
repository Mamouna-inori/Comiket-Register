import React, { useEffect, useRef, useState } from 'react';
import { Box, Button } from './ui';
import { isDemo } from './lib/store';
import {
  ChainLeg,
  POLL_INTERVAL_MS,
  TrainDisplay,
  TrainEntry,
  TrackerState,
  chainFor,
  demoTrains,
  initialTracker,
  positionInfo,
  secToHHMM,
  stationIndex,
  stepTracker,
  upcomingStations,
} from './lib/train';

/**
 * 運転情報画面（exe D01AB の移植表示）。
 * TrainLCDController v2 の各駅停車チェーンを追跡し、現在位置を
 * 運転情報の表示形式（列車番号・時刻表パネル・次行路・編成ドア）で出す。
 * レイアウト出典: tims-research/exe-analysis.md「運転情報画面 D01AB」。
 *
 * 小田急列車位置APIは CORS が公式アプリのオリジン限定のため、
 * ブラウザから直接は取得できない（2026-12-12 実測）。取得は
 * 直接 → 公開CORSプロキシ の順に試し、全て失敗したら取得待ち表示に落とす。
 * APIキーは公式Webアプリ同梱の公開キーを実行時にJSから抽出する
 * （v2 modApi と同じ方式。コード内には保存しない）。
 */

const APP_PAGE =
  'https://d2zwzqde6wo0xp.cloudfront.net/trainlocation?station_code=018&auto=1&app_version=3.14.0';
const API_BASE = 'https://d6oynijiy33tb.cloudfront.net';

let cachedKey: string | null = null;

async function fetchText(url: string, headers?: Record<string, string>): Promise<string> {
  const attempts = [url, `https://corsproxy.io/?url=${encodeURIComponent(url)}`];
  let lastError: unknown = null;
  for (const u of attempts) {
    try {
      const res = await fetch(u, { headers, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError ?? new Error('fetch failed');
}

async function apiKey(): Promise<string> {
  if (cachedKey) return cachedKey;
  const html = await fetchText(APP_PAGE);
  const jsPath = html.match(/\/assets\/index-[^"]+\.js/)?.[0];
  if (!jsPath) throw new Error('app js not found');
  const js = await fetchText(`https://d2zwzqde6wo0xp.cloudfront.net${jsPath}`);
  const key = js.match(/"x-api-key"\s*:\s*"([^"]+)"/)?.[1];
  if (!key) throw new Error('api key not found');
  cachedKey = key;
  return key;
}

async function fetchTrains(): Promise<Map<string, TrainEntry>> {
  const key = await apiKey();
  const body = await fetchText(`${API_BASE}/trains`, { 'x-api-key': key });
  const root = JSON.parse(body) as { trains?: TrainEntry[] };
  const out = new Map<string, TrainEntry>();
  for (const t of root.trains ?? []) {
    if (t && typeof t.train_code === 'string') out.set(t.train_code, t);
  }
  return out;
}

/** 次駅到着見込み（0時からの秒）。取得できなければ null（v2 NextStationEta） */
async function fetchEta(code: string, stationName: string): Promise<number | null> {
  try {
    const key = await apiKey();
    const body = await fetchText(`${API_BASE}/trains/${code}?version=v2`, { 'x-api-key': key });
    const root = JSON.parse(body) as Array<{
      arrive_times?: Array<{
        station_name: string;
        estimate_arrive_time: number | null;
        arrive_time: number | null;
      }>;
    }>;
    const item = root?.[0]?.arrive_times?.find((a) => a.station_name === stationName);
    if (!item) return null;
    return item.estimate_arrive_time ?? item.arrive_time ?? null;
  } catch {
    return null;
  }
}

function nowSecOf(d: Date): number {
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
}

/** 時刻表パネルの着/発時刻（始発発・終着着はチェーン時刻、中間は線形補間の目安） */
function stationTimes(
  leg: ChainLeg | null,
  station: string,
): { arr: string; dep: string } {
  if (!leg) return { arr: '--:--', dep: '--:--' };
  const fromIdx = stationIndex(leg.fromName);
  const toIdx = stationIndex(leg.toName);
  const idx = stationIndex(station);
  if (fromIdx < 0 || toIdx < 0 || idx < 0 || fromIdx === toIdx) {
    return { arr: '--:--', dep: '--:--' };
  }
  const frac = (idx - fromIdx) / (toIdx - fromIdx);
  const t = leg.depSec + frac * (leg.arrSec - leg.depSec);
  return {
    arr: station === leg.fromName ? '--:--' : secToHHMM(Math.round(t)),
    dep: station === leg.toName ? '--:--' : secToHHMM(Math.round(t)),
  };
}

export function OperationScreen() {
  const trackerRef = useRef<TrackerState>(initialTracker());
  const [display, setDisplay] = useState<TrainDisplay>(trackerRef.current.display);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [lastFetch, setLastFetch] = useState<Date | null>(null);
  const [leg, setLeg] = useState<ChainLeg | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      const now = new Date();
      const legs = chainFor(now);
      const nowSec = nowSecOf(now);
      try {
        let trains: Map<string, TrainEntry>;
        let etaSec: number | null = null;
        if (isDemo) {
          ({ trains, etaSec } = demoTrains(legs, nowSec));
        } else {
          trains = await fetchTrains();
          // 駅間走行中のチェーン列車があれば次駅ETAを取る（v2と同じ）
          for (const l of legs) {
            const entry = trains.get(l.code);
            if (!entry || entry.position_id == null) continue;
            const info = positionInfo(entry.position_id);
            if (info?.type !== 'segment') continue;
            const down = stationIndex(l.fromName) <= stationIndex(l.toName);
            etaSec = await fetchEta(l.code, down ? info.toName : info.fromName);
            break;
          }
        }
        if (cancelled) return;
        trackerRef.current = stepTracker(trackerRef.current, legs, trains, etaSec, nowSec);
        setDisplay(trackerRef.current.display);
        setLeg(legs[trackerRef.current.legIndex] ?? null);
        setFetchFailed(false);
        setLastFetch(now);
      } catch {
        if (cancelled) return;
        // 取得失敗時は取得待ち表示に落とす（状態機械は保持し、復帰時に再開）
        setFetchFailed(true);
      }
    };
    void poll();
    const id = setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const shown: TrainDisplay = fetchFailed
    ? { ...display, kind: 'waiting', zoneText: '取得待ち' }
    : display;
  const stations = upcomingStations(shown, 7);
  const doorOpen = shown.kind === 'station';
  const nextLeg = shown.nextLeg;

  return (
    <Box className="top-screen">
      {/* exe D01AB 上段: Ｐ列番・設定完了・通過設定 */}
      <Box className="top-subrow">
        <span className="top-pnum">{shown.code ?? '－－－－'}</span>
        <span className="top-ptitle">Ｐ列番</span>
        <span className="top-setdone">{fetchFailed ? '取得待ち' : '設定完了'}</span>
        <span className="top-pass">通過設定</span>
      </Box>

      {/* 列車番号・行路番号 / 無線ch・運転速度（実データなしは「－」） */}
      <Box className="top-headrow">
        <Box className="top-headlabels">
          <span>列車番号</span>
          <span>行路番号</span>
        </Box>
        <Box className="top-trainnum">
          <span className="top-trainnum-value">
            {shown.code ? `${shown.typeName}　${shown.destName ?? ''}行　${shown.code}` : '－－－－'}
          </span>
          <span className="top-course">
            {leg ? `${leg.fromName} ${secToHHMM(leg.depSec)}発 → ${leg.toName} ${secToHHMM(leg.arrSec)}着` : '－'}
            {shown.delayMin != null && shown.delayMin > 0 ? `　遅れ${shown.delayMin}分` : ''}
          </span>
        </Box>
        <Box className="top-headlabels top-headlabels-right">
          <span>無線　　ch</span>
          <span>運転速度</span>
        </Box>
        <Box className="top-headvalues">
          <span>－</span>
          <span>－</span>
        </Box>
      </Box>

      {/* 時刻表パネル（exe timetablePanel 800x176: 駅名縦書き列＋着/発/番線） */}
      <Box className="top-timetable" aria-label="時刻表">
        {stations.length === 0 ? (
          <Box className="top-tt-empty">{shown.zoneText}</Box>
        ) : (
          stations.map((st, i) => {
            const times = stationTimes(leg, st);
            const isNext = i === 0 && (shown.kind === 'segment' || shown.kind === 'soon');
            const isHere = i === 0 && shown.kind === 'station';
            return (
              <Box
                key={`${st}-${i}`}
                className={`top-tt-col${isNext ? ' top-tt-next' : ''}${isHere ? ' top-tt-here' : ''}`}
              >
                <span className="top-tt-station">{st}</span>
                <span className="top-tt-time">{times.arr}</span>
                <span className="top-tt-time">{times.dep}</span>
                <span className="top-tt-track">番線</span>
              </Box>
            );
          })
        )}
        <Box className="top-tt-dest">
          <span>{shown.destName ?? ''}</span>
          <span>行</span>
        </Box>
      </Box>

      {/* 現在位置 / 次行路パネル（exe nextPanel 280x54） */}
      <Box className="top-midrow">
        <Box className="top-zone">
          <span className="top-zone-label">現在位置</span>
          <span className="top-zone-value">
            {shown.kind === 'station' && shown.stationName
              ? `${shown.stationName}停車中`
              : shown.zoneText}
          </span>
          <span className="top-zone-sub">
            {lastFetch
              ? `取得 ${lastFetch.toLocaleTimeString('ja-JP', { hour12: false })}`
              : '取得待ち'}
            {isDemo ? '（デモ）' : ''}
          </span>
        </Box>
        <Box className="top-nextpanel">
          <span className="top-next-title">次行路</span>
          {nextLeg ? (
            <>
              <span className="top-next-code">
                {nextLeg.kind === 'D' ? '回送' : '各駅停車'} {nextLeg.code}
              </span>
              <span className="top-next-time">
                {nextLeg.fromName} {secToHHMM(nextLeg.depSec)}発
              </span>
              <span className="top-next-time">
                {nextLeg.toName} {secToHHMM(nextLeg.arrSec)}着
              </span>
            </>
          ) : (
            <span className="top-next-code">－</span>
          )}
        </Box>
      </Box>

      {/* 編成・ドア表示（exe blackPanel 742x81 + train） */}
      <Box className="top-blackpanel">
        <span className="top-door-title">ドア</span>
        <span className={doorOpen ? 'top-door top-door-open' : 'top-door'}>
          {doorOpen ? '開' : '閉'}
        </span>
        <Box className="top-formation" aria-label="編成">
          {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((car) => (
            <span key={car} className="top-car">{car}</span>
          ))}
        </Box>
      </Box>

      {/* exe下部操作ボタン（列車選別・設定 105x46）。機能なしのため無効表示 */}
      <Box className="top-actions">
        <Button disabled>列車選別</Button>
        <Button disabled>設　定</Button>
      </Box>
    </Box>
  );
}
