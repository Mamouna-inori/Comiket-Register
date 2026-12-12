import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  ButtonBase,
  Card,
  CardActionArea,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Container,
  CssBaseline,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  Grid,
  IconButton,
  InputLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Stack,
  Switch,
  TextField,
  ThemeProvider,
  Toolbar,
  Tooltip,
  Typography,
  createTheme,
  useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import LightModeIcon from '@mui/icons-material/LightMode';
import ScreenLockPortraitIcon from '@mui/icons-material/ScreenLockPortrait';
import ShoppingCartIcon from '@mui/icons-material/ShoppingCart';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import DownloadIcon from '@mui/icons-material/Download';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import CloudDoneIcon from '@mui/icons-material/CloudDone';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import EventIcon from '@mui/icons-material/Event';
import GroupsIcon from '@mui/icons-material/Groups';
import LightbulbIcon from '@mui/icons-material/Lightbulb';
import StorefrontIcon from '@mui/icons-material/Storefront';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import HistoryIcon from '@mui/icons-material/History';
import BarChartIcon from '@mui/icons-material/BarChart';
import {
  Counts,
  DENOMINATIONS,
  EventInfo,
  Item,
  LedgerEntry,
  MODES,
  ModeId,
  SaleLine,
  UserInfo,
  ALL_MODES,
  addCounts,
  usesSharedCatalog,
  countsTotal,
  emptyCounts,
  normalizeCounts,
  yen,
} from './lib/types';
import { makeChange, settleAllocation } from './lib/money';
import { Aggregate, aggregate, ledgerToCsv, remainingStock, settlementProgress } from './lib/ledger';
import {
  cancelEntry,
  getEventData,
  getEvents,
  getItemsOf,
  getUsers,
  isConnected,
  isDemo,
  newId,
  pendingCount,
  renameUser as renameUserInStore,
  resetDemo,
  subscribeStore,
  writeEntry,
  writeEvent,
  writeItem,
  writeTransferPair,
  writeUser,
} from './lib/store';
import { collectUserNames, unionNames, validateUserName } from './lib/users';

const SELECTION_KEY = `comiket-register-selection-v1${isDemo ? '-demo' : ''}`;
const DARK_KEY = 'comiket-register-dark-v1';

// ---- Material 3 (Expressive) デザインシステム ----
// MUI は M3 / M3 Expressive を完全実装していないため、テーマ＋カスタムスタイルで
// 公式仕様のカラーロール・シェイプ/タイプスケール・コンポーネント寸法・
// モーション（emphasized イージング／Expressive スプリング近似）に沿わせる。
// Liquid Glass / Fluent 風の半透明・blur 等、M3 仕様に無い要素は使わない。
//
// カラー: モードごとの seed カラーから M3 のトーン割り当て
// （light: primary=tone40 / onPrimary=tone100 / primaryContainer=tone90 /
//   onPrimaryContainer=tone10、dark: primary=tone80 / onPrimary=tone20 /
//   primaryContainer=tone30 / onPrimaryContainer=tone90 等）で各ロールを構成。
// 値は HCT 生成ライブラリではなく手作業でトーン近似したもの。
const EASING_EMPHASIZED = 'cubic-bezier(0.2, 0, 0, 1)';
const EASING_STANDARD = 'cubic-bezier(0.2, 0, 0, 1)';
// Expressive の spatial spring（形状モーフ・選択インジケーター）の CSS 近似
const EASING_SPRING = 'cubic-bezier(0.34, 1.4, 0.64, 1)';

interface ColorScheme {
  primary: string; onPrimary: string; primaryContainer: string; onPrimaryContainer: string;
  secondary: string; onSecondary: string; secondaryContainer: string; onSecondaryContainer: string;
  tertiary: string; onTertiary: string; tertiaryContainer: string; onTertiaryContainer: string;
  error: string; onError: string; errorContainer: string; onErrorContainer: string;
  surface: string; onSurface: string; surfaceVariant: string; onSurfaceVariant: string;
  outline: string; outlineVariant: string;
  surfaceContainerLowest: string; surfaceContainerLow: string; surfaceContainer: string;
  surfaceContainerHigh: string; surfaceContainerHighest: string;
  inverseSurface: string; inverseOnSurface: string; inversePrimary: string;
}

const ERROR_LIGHT = {
  error: '#ba1a1a', onError: '#ffffff', errorContainer: '#ffdad6', onErrorContainer: '#93000a',
};
const ERROR_DARK = {
  error: '#ffb4ab', onError: '#690005', errorContainer: '#93000a', onErrorContainer: '#ffdad6',
};

const MODE_SCHEMES: Record<ModeId, { description: string; light: ColorScheme; dark: ColorScheme }> = {
  maku: {
    description: 'LED・方向幕まわりのレジ。頒布物はイベントごとに管理します。',
    light: {
      ...ERROR_LIGHT,
      primary: '#006a60', onPrimary: '#ffffff', primaryContainer: '#9ff2e0', onPrimaryContainer: '#00201b',
      secondary: '#4a635e', onSecondary: '#ffffff', secondaryContainer: '#cde8e1', onSecondaryContainer: '#05201b',
      tertiary: '#456179', onTertiary: '#ffffff', tertiaryContainer: '#cbe6ff', onTertiaryContainer: '#001e30',
      surface: '#f4fbf8', onSurface: '#161d1b', surfaceVariant: '#dae5e0', onSurfaceVariant: '#3f4946',
      outline: '#6f7976', outlineVariant: '#bec9c4',
      surfaceContainerLowest: '#ffffff', surfaceContainerLow: '#eef5f1', surfaceContainer: '#e8f0ec',
      surfaceContainerHigh: '#e2eae6', surfaceContainerHighest: '#dde5e0',
      inverseSurface: '#2b3230', inverseOnSurface: '#ecf2ef', inversePrimary: '#53dbc7',
    },
    dark: {
      ...ERROR_DARK,
      primary: '#53dbc7', onPrimary: '#00382f', primaryContainer: '#005047', onPrimaryContainer: '#9ff2e0',
      secondary: '#b1ccc5', onSecondary: '#1c3530', secondaryContainer: '#334b46', onSecondaryContainer: '#cde8e1',
      tertiary: '#adcbe3', onTertiary: '#143347', tertiaryContainer: '#2c4a63', onTertiaryContainer: '#cbe6ff',
      surface: '#0e1513', onSurface: '#dde5e0', surfaceVariant: '#3f4946', onSurfaceVariant: '#bec9c4',
      outline: '#89938f', outlineVariant: '#3f4946',
      surfaceContainerLowest: '#090f0d', surfaceContainerLow: '#161d1b', surfaceContainer: '#1a211f',
      surfaceContainerHigh: '#252b29', surfaceContainerHighest: '#303634',
      inverseSurface: '#dde5e0', inverseOnSurface: '#2b3230', inversePrimary: '#006a60',
    },
  },
  yakiri: {
    description: '統括部のレジ。頒布物一覧は関西支部と共通、台帳は支部ごとに分離します。',
    light: {
      ...ERROR_LIGHT,
      primary: '#4355b9', onPrimary: '#ffffff', primaryContainer: '#dee0ff', onPrimaryContainer: '#00105c',
      secondary: '#595d72', onSecondary: '#ffffff', secondaryContainer: '#dfe1f9', onSecondaryContainer: '#171b2c',
      tertiary: '#74546f', onTertiary: '#ffffff', tertiaryContainer: '#ffd7f3', onTertiaryContainer: '#2b1229',
      surface: '#fbf8ff', onSurface: '#1b1b21', surfaceVariant: '#e3e1ec', onSurfaceVariant: '#46464f',
      outline: '#767680', outlineVariant: '#c7c5d0',
      surfaceContainerLowest: '#ffffff', surfaceContainerLow: '#f5f2fa', surfaceContainer: '#efedf4',
      surfaceContainerHigh: '#e9e7ef', surfaceContainerHighest: '#e3e1e9',
      inverseSurface: '#303036', inverseOnSurface: '#f2eff7', inversePrimary: '#b8c4ff',
    },
    dark: {
      ...ERROR_DARK,
      primary: '#b8c4ff', onPrimary: '#0a2472', primaryContainer: '#2a3da8', onPrimaryContainer: '#dee0ff',
      secondary: '#c3c5dd', onSecondary: '#2d3042', secondaryContainer: '#434659', onSecondaryContainer: '#dfe1f9',
      tertiary: '#e3badb', onTertiary: '#43263f', tertiaryContainer: '#5b3d57', onTertiaryContainer: '#ffd7f3',
      surface: '#131318', onSurface: '#e4e1e9', surfaceVariant: '#46464f', onSurfaceVariant: '#c7c5d0',
      outline: '#90909a', outlineVariant: '#46464f',
      surfaceContainerLowest: '#0e0e13', surfaceContainerLow: '#1b1b21', surfaceContainer: '#1f1f25',
      surfaceContainerHigh: '#2a292f', surfaceContainerHighest: '#35343a',
      inverseSurface: '#e4e1e9', inverseOnSurface: '#303036', inversePrimary: '#4355b9',
    },
  },
  'yakiri-kansai': {
    description: '関西支部のレジ。頒布物一覧は統括部と共通、台帳は支部ごとに分離します。',
    light: {
      ...ERROR_LIGHT,
      primary: '#9c4400', onPrimary: '#ffffff', primaryContainer: '#ffdbc9', onPrimaryContainer: '#341100',
      secondary: '#77574a', onSecondary: '#ffffff', secondaryContainer: '#ffdbcf', onSecondaryContainer: '#2c160d',
      tertiary: '#7a5901', onTertiary: '#ffffff', tertiaryContainer: '#ffdea6', onTertiaryContainer: '#271900',
      surface: '#fff8f5', onSurface: '#201a17', surfaceVariant: '#f2dfd8', onSurfaceVariant: '#53433d',
      outline: '#85736c', outlineVariant: '#d8c2b9',
      surfaceContainerLowest: '#ffffff', surfaceContainerLow: '#fef1eb', surfaceContainer: '#f8ebe5',
      surfaceContainerHigh: '#f2e5df', surfaceContainerHighest: '#ece0da',
      inverseSurface: '#362f2b', inverseOnSurface: '#fbeee8', inversePrimary: '#ffb68f',
    },
    dark: {
      ...ERROR_DARK,
      primary: '#ffb68f', onPrimary: '#562000', primaryContainer: '#7c2e00', onPrimaryContainer: '#ffdbc9',
      secondary: '#e7bdb0', onSecondary: '#442a21', secondaryContainer: '#5d4037', onSecondaryContainer: '#ffdbcf',
      tertiary: '#e9c16d', onTertiary: '#412d00', tertiaryContainer: '#5c4300', onTertiaryContainer: '#ffdea6',
      surface: '#171210', onSurface: '#ece0da', surfaceVariant: '#53433d', onSurfaceVariant: '#d8c2b9',
      outline: '#a08c84', outlineVariant: '#53433d',
      surfaceContainerLowest: '#120d0b', surfaceContainerLow: '#201a17', surfaceContainer: '#251e1b',
      surfaceContainerHigh: '#2f2723', surfaceContainerHighest: '#3a322e',
      inverseSurface: '#ece0da', inverseOnSurface: '#362f2b', inversePrimary: '#9c4400',
    },
  },
};
const MODE_ICONS: Record<ModeId, typeof LightbulbIcon> = {
  maku: LightbulbIcon,
  yakiri: GroupsIcon,
  'yakiri-kansai': StorefrontIcon,
};

interface Selection {
  mode: ModeId | null;
  user: string | null;
  eventId: string | null;
}

function loadSelection(): Selection {
  try {
    const raw = localStorage.getItem(SELECTION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Selection;
      if (parsed.mode !== null && !(parsed.mode in MODES)) {
        return { mode: null, user: null, eventId: null };
      }
      return parsed;
    }
  } catch { /* ignore */ }
  return { mode: null, user: null, eventId: null };
}

function useStoreTick() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeStore(() => setTick((t) => t + 1)), []);
}

function useWakeLock(enabled: boolean) {
  const lockRef = useRef<{ release: () => Promise<void> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const request = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (enabled && nav.wakeLock && document.visibilityState === 'visible') {
          lockRef.current = await nav.wakeLock.request('screen');
        }
      } catch { /* 非対応・拒否時は無視 */ }
    };
    if (enabled) void request();
    const onVis = () => {
      if (!cancelled && enabled && document.visibilityState === 'visible') void request();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lockRef.current?.release().catch(() => undefined);
      lockRef.current = null;
    };
  }, [enabled]);
}

// ---------------- 共通部品 ----------------

function CountsEditor(props: {
  value: Counts;
  onChange: (c: Counts) => void;
  maxCounts?: Counts;
  label?: string;
}) {
  const value = normalizeCounts(props.value);
  const setCount = (denom: number, n: number) => {
    const next = { ...value, [String(denom)]: Math.max(0, Math.trunc(n) || 0) };
    props.onChange(next);
  };
  return (
    <Box>
      {props.label && (
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{props.label}</Typography>
      )}
      <Grid container spacing={1}>
        {DENOMINATIONS.map((d) => {
          const count = value[String(d)] || 0;
          const max = props.maxCounts ? props.maxCounts[String(d)] || 0 : undefined;
          const over = max !== undefined && count > max;
          return (
            <Grid key={d} size={{ xs: 4, sm: 4 }}>
              <Paper variant="outlined" sx={{ p: 0.5, borderRadius: '8px', borderColor: over ? 'error.main' : undefined }}>
                <Typography variant="caption" color={over ? 'error' : 'text.secondary'}>
                  {d.toLocaleString()}円{max !== undefined ? ` / 在庫${max}` : ''}
                </Typography>
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <IconButton size="small" onClick={() => setCount(d, count - 1)} disabled={count <= 0}>
                    <RemoveIcon fontSize="small" />
                  </IconButton>
                  <TextField
                    size="small"
                    variant="standard"
                    type="number"
                    value={count}
                    onChange={(e) => setCount(d, Number(e.target.value))}
                    inputProps={{ min: 0, style: { textAlign: 'center', width: 44 } }}
                    error={over}
                  />
                  <IconButton size="small" onClick={() => setCount(d, count + 1)}>
                    <AddIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </Paper>
            </Grid>
          );
        })}
      </Grid>
      <Typography variant="body2" sx={{ mt: 1, textAlign: 'right' }}>
        合計 <b>{yen(countsTotal(value))}</b>
      </Typography>
    </Box>
  );
}

function DenomChips({ counts }: { counts: Counts }) {
  const c = normalizeCounts(counts);
  const parts = DENOMINATIONS.filter((d) => (c[String(d)] || 0) !== 0);
  if (parts.length === 0) return <Typography variant="body2" color="text.secondary">なし</Typography>;
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {parts.map((d) => (
        <Chip key={d} size="small" label={`${d.toLocaleString()}円×${c[String(d)]}`} />
      ))}
    </Stack>
  );
}

function UserSelect(props: {
  users: string[];
  value: string;
  onChange: (u: string) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <FormControl fullWidth disabled={props.disabled}>
      <InputLabel>{props.label}</InputLabel>
      <Select label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {(props.users.includes(props.value) ? props.users : [...props.users, props.value]).map((u) => (
          <MenuItem key={u} value={u}>{u}</MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

function UserNameDialog(props: {
  title: string;
  initialName: string;
  existingNames: string[];
  excludeName?: string;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(props.initialName);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const v = validateUserName(name, props.existingNames, props.excludeName);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setSaving(true);
    try {
      await props.onSave(v.name);
      props.onClose();
    } catch {
      setError('保存に失敗しました。もう一度お試しください');
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : props.onClose} fullWidth maxWidth="xs">
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="ユーザー名"
            value={name}
            onChange={(e) => { setName(e.target.value); setError(''); }}
            error={error !== ''}
            helperText={error || undefined}
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
          />
          {props.excludeName && (
            <Alert severity="info">
              名前を変更すると、過去の頒布物・台帳内の「{props.excludeName}」の記録も新しい名前に書き換わります。
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={saving}>キャンセル</Button>
        <Button variant="contained" onClick={() => void save()} disabled={saving}>
          {saving ? '保存中…' : '保存'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function UserManageDialog(props: {
  users: UserInfo[];
  existingNames: string[];
  onClose: () => void;
  onAdd: (name: string) => Promise<void>;
  onRename: (user: UserInfo, name: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<UserInfo | 'new' | null>(null);
  const existingNames = props.existingNames;
  return (
    <>
      <Dialog open onClose={props.onClose} fullWidth maxWidth="xs">
        <DialogTitle>ユーザー管理</DialogTitle>
        <DialogContent>
          <List>
            {props.users.map((u) => (
              <ListItem
                key={u.id}
                divider
                secondaryAction={
                  <IconButton aria-label={`${u.name} の名前を変更`} onClick={() => setEditing(u)}>
                    <EditIcon />
                  </IconButton>
                }
              >
                <ListItemText primary={u.name} />
              </ListItem>
            ))}
          </List>
          <Typography variant="body2" color="text.secondary">
            台帳の参照を守るため、ユーザーの削除はできません。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button startIcon={<PersonAddIcon />} onClick={() => setEditing('new')}>
            ユーザー追加
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={props.onClose}>閉じる</Button>
        </DialogActions>
      </Dialog>
      {editing && (
        <UserNameDialog
          title={editing === 'new' ? 'ユーザーを追加' : '名前を変更'}
          initialName={editing === 'new' ? '' : editing.name}
          existingNames={existingNames}
          excludeName={editing === 'new' ? undefined : editing.name}
          onClose={() => setEditing(null)}
          onSave={(name) =>
            editing === 'new' ? props.onAdd(name) : props.onRename(editing, name)
          }
        />
      )}
    </>
  );
}

const ENTRY_LABEL: Record<LedgerEntry['type'], string> = {
  reserve: '準備金',
  sale: '会計',
  withdraw: '途中出金',
  adjust: '調整',
  cancel: '取消',
  'transfer-out': 'モード間受け渡し（送出）',
  'transfer-in': 'モード間受け渡し（受入）',
};

function entryAmount(e: LedgerEntry): number {
  if (e.type === 'sale') return e.total ?? 0;
  if (
    e.type === 'reserve' || e.type === 'withdraw' ||
    e.type === 'transfer-out' || e.type === 'transfer-in'
  ) return countsTotal(e.counts);
  if (e.type === 'adjust') return e.amount ?? countsTotal(e.deltaCounts);
  return 0;
}

function entryDetail(e: LedgerEntry): string {
  if (e.type === 'sale') {
    return (e.items ?? []).map((l) => `${l.name}×${l.qty}`).join('、');
  }
  if (e.type === 'cancel') return e.note ?? 'エントリを取り消し';
  if (e.type === 'transfer-out' || e.type === 'transfer-in') {
    const counterpart = e.counterpartMode ? MODES[e.counterpartMode].label : '';
    const dir = e.type === 'transfer-out' ? 'へ送出' : 'から受入';
    return `${counterpart}「${e.counterpartEventName ?? ''}」${dir}${e.note ? ` / ${e.note}` : ''}`;
  }
  return e.note ?? '';
}

// ---------------- ダイアログ群 ----------------

function CheckoutDialog(props: {
  lines: SaleLine[];
  total: number;
  drawer: Counts;
  actor: string;
  onClose: () => void;
  onConfirm: (sale: LedgerEntry, adjust: LedgerEntry | null) => void;
}) {
  const [received, setReceived] = useState<Counts>(emptyCounts());
  const [manual, setManual] = useState(false);
  const [manualChange, setManualChange] = useState<Counts>(emptyCounts());
  const receivedTotal = countsTotal(received);
  const changeDue = receivedTotal - props.total;
  const available = useMemo(() => addCounts(props.drawer, received), [props.drawer, received]);
  const suggestion = useMemo(
    () => (changeDue >= 0 ? makeChange(changeDue, available) : null),
    [changeDue, available],
  );
  const actualChange = manual ? manualChange : suggestion ?? emptyCounts();
  const actualTotal = countsTotal(actualChange);
  const diff = changeDue - actualTotal;
  const overCounts = DENOMINATIONS.some(
    (d) => (actualChange[String(d)] || 0) > (available[String(d)] || 0),
  );
  const canConfirm =
    props.lines.length > 0 &&
    receivedTotal >= props.total &&
    !overCounts &&
    (suggestion !== null || manual);

  const setQuick = (kind: 'exact' | number) => {
    if (kind === 'exact') {
      const unlimited: Counts = {};
      for (const d of DENOMINATIONS) unlimited[String(d)] = 999;
      setReceived(makeChange(props.total, unlimited) ?? emptyCounts());
    } else {
      setReceived({ ...emptyCounts(), [String(kind)]: 1 });
    }
    setManual(false);
  };

  const confirm = () => {
    const sale: LedgerEntry = {
      id: newId(),
      type: 'sale',
      createdAt: Date.now(),
      actor: props.actor,
      items: props.lines,
      total: props.total,
      received: normalizeCounts(received),
      change: normalizeCounts(actualChange),
    };
    const adjust: LedgerEntry | null =
      diff !== 0
        ? {
            id: newId(),
            type: 'adjust',
            createdAt: Date.now(),
            actor: props.actor,
            target: props.actor,
            deltaCounts: {},
            amount: diff,
            note: `お釣り差額（本来${yen(changeDue)}・実際${yen(actualTotal)}）`,
          }
        : null;
    props.onConfirm(sale, adjust);
  };

  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>会計 — 合計 {yen(props.total)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Box>
            {props.lines.map((l) => (
              <Stack key={l.itemId} direction="row" justifyContent="space-between">
                <Typography variant="body2">{l.name} ×{l.qty}</Typography>
                <Typography variant="body2">{yen(l.price * l.qty)}</Typography>
              </Stack>
            ))}
          </Box>
          <Divider />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button size="small" variant="outlined" onClick={() => setQuick('exact')}>ちょうど</Button>
            {[1000, 5000, 10000].map((d) => (
              <Button key={d} size="small" variant="outlined" onClick={() => setQuick(d)}>
                {d.toLocaleString()}円
              </Button>
            ))}
            <Button size="small" onClick={() => { setReceived(emptyCounts()); setManual(false); }}>
              クリア
            </Button>
          </Stack>
          <CountsEditor label="受け取った金種" value={received} onChange={(c) => { setReceived(c); setManual(false); }} />
          {receivedTotal < props.total && (
            <Alert severity="warning">あと {yen(props.total - receivedTotal)} 足りません</Alert>
          )}
          {receivedTotal >= props.total && (
            <>
              <Typography variant="h6">お釣り {yen(changeDue)}</Typography>
              {suggestion !== null && !manual && <DenomChips counts={suggestion} />}
              {suggestion === null && !manual && (
                <Alert severity="error">
                  レジ内の金種ではお釣りをちょうど作れません。手動で実際に渡す金種を入力してください（差額は調整として記録されます）。
                </Alert>
              )}
              <FormControlLabel
                control={
                  <Switch
                    checked={manual}
                    onChange={(e) => {
                      setManual(e.target.checked);
                      if (e.target.checked) setManualChange(suggestion ?? emptyCounts());
                    }}
                  />
                }
                label="実際に渡す金種を手動で指定"
              />
              {manual && (
                <CountsEditor
                  label="実際に渡すお釣り"
                  value={manualChange}
                  onChange={setManualChange}
                  maxCounts={available}
                />
              )}
              {manual && diff !== 0 && (
                <Alert severity="info">
                  本来のお釣りとの差額 {yen(diff)} は、{props.actor} の調整として記録されます。
                </Alert>
              )}
              {overCounts && <Alert severity="error">レジ内にない金種が含まれています</Alert>}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button variant="contained" disabled={!canConfirm} onClick={confirm}>
          会計を確定
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ReserveDialog(props: {
  users: string[];
  actor: string;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
}) {
  const [target, setTarget] = useState(props.actor);
  const [counts, setCounts] = useState<Counts>(emptyCounts());
  const [note, setNote] = useState('');
  const total = countsTotal(counts);
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>準備金・予備金を追加</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <UserSelect users={props.users} value={target} onChange={setTarget} label="入れた人（対象ユーザー）" />
          <CountsEditor label="入れる金種" value={counts} onChange={setCounts} />
          <TextField label="メモ（任意）" value={note} onChange={(e) => setNote(e.target.value)} size="small" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={total <= 0}
          onClick={() =>
            props.onConfirm({
              id: newId(), type: 'reserve', createdAt: Date.now(), actor: props.actor,
              target, counts: normalizeCounts(counts), note: note || undefined,
            })
          }
        >
          {yen(total)} を追加
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function WithdrawDialog(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  agg: Aggregate;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
  /** 精算画面から開く場合の初期値（対象ユーザー固定・提案金種入り） */
  settlement?: { target: string; counts: Counts };
}) {
  const [target, setTarget] = useState(props.settlement?.target ?? props.actor);
  const [amount, setAmount] = useState(
    props.settlement ? countsTotal(props.settlement.counts) : 0,
  );
  const [manual, setManual] = useState(!!props.settlement);
  const [manualCounts, setManualCounts] = useState<Counts>(
    props.settlement ? normalizeCounts(props.settlement.counts) : emptyCounts(),
  );
  const [note, setNote] = useState(props.settlement ? '精算支払い' : '');
  const withdrawable = props.agg.users[target]?.withdrawable ?? 0;
  const allocation = props.agg.users[target]?.allocation ?? 0;
  const suggestion = useMemo(
    () => (amount > 0 ? makeChange(amount, props.drawer) : null),
    [amount, props.drawer],
  );
  const actual = manual ? manualCounts : suggestion ?? emptyCounts();
  const actualTotal = countsTotal(actual);
  const overCounts = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) > (props.drawer[String(d)] || 0),
  );
  // 精算支払いでは金種差額で配分額より多く渡すこともあるため上限チェックを外し、
  // 差額は配分残高（未払い／渡し過ぎ）として残す
  const canConfirm =
    amount > 0 && (props.settlement || amount <= withdrawable) &&
    actualTotal === amount && !overCounts &&
    (suggestion !== null || manual);
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>{props.settlement ? '配分の支払いを記録' : '途中出金'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <UserSelect
            users={props.users}
            value={target}
            onChange={setTarget}
            label={props.settlement ? '配分を渡す人（対象ユーザー）' : '出金する人（対象ユーザー）'}
            disabled={!!props.settlement}
          />
          <Alert severity="info">
            {target} の{props.settlement ? '配分残高' : '出金可能額（準備金＋売上−出金済み＋調整＋モード間受入−送出）'}:{' '}
            <b>{yen(props.settlement ? allocation : withdrawable)}</b>
          </Alert>
          {props.settlement && amount !== allocation && (
            <Alert severity="warning">
              配分残高 {yen(allocation)} に対して {yen(amount)} を渡します。
              差額 {yen(Math.abs(amount - allocation))} は
              {amount < allocation
                ? '未払いの配分残高として残ります（後で追加で渡せます）。'
                : '渡し過ぎとして配分残高に残ります（後渡しで調整してください）。'}
            </Alert>
          )}
          <TextField
            label={props.settlement ? '渡す額（円）' : '出金額（円）'}
            type="number"
            value={amount || ''}
            onChange={(e) => { setAmount(Math.max(0, Math.trunc(Number(e.target.value)) || 0)); setManual(false); }}
            inputProps={{ min: 0 }}
          />
          {!props.settlement && amount > withdrawable && (
            <Alert severity="error">出金可能額を超えています</Alert>
          )}
          {amount > 0 && (props.settlement || amount <= withdrawable) && suggestion !== null && !manual && (
            <>
              <Typography variant="subtitle2">金種の提案</Typography>
              <DenomChips counts={suggestion} />
            </>
          )}
          {amount > 0 && suggestion === null && !manual && (
            <Alert severity="error">レジ内の金種ではちょうど作れません。手動で指定してください。</Alert>
          )}
          <FormControlLabel
            control={
              <Switch
                checked={manual}
                onChange={(e) => {
                  setManual(e.target.checked);
                  if (e.target.checked) setManualCounts(suggestion ?? manualCounts);
                }}
              />
            }
            label="金種を手動で指定"
          />
          {manual && (
            <CountsEditor
              label={props.settlement ? '渡す金種（精算の提案が入っています）' : '出す金種'}
              value={manualCounts}
              onChange={(c) => { setManualCounts(c); setAmount(countsTotal(c)); }}
              maxCounts={props.drawer}
            />
          )}
          {manual && actualTotal !== amount && (
            <Alert severity="warning">金種の合計（{yen(actualTotal)}）が出金額と一致していません</Alert>
          )}
          <TextField label="メモ（任意）" value={note} onChange={(e) => setNote(e.target.value)} size="small" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={!canConfirm}
          onClick={() =>
            props.onConfirm({
              id: newId(), type: 'withdraw', createdAt: Date.now(), actor: props.actor,
              target, counts: normalizeCounts(actual), note: note || undefined,
            })
          }
        >
          {props.settlement ? `${yen(amount)} の支払いを記録` : `${yen(amount)} を出金`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AdjustDialog(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
}) {
  const [kind, setKind] = useState<'expense' | 'shortage' | 'surplus'>('expense');
  const [target, setTarget] = useState(props.actor);
  const [counts, setCounts] = useState<Counts>(emptyCounts());
  const [note, setNote] = useState('');
  const total = countsTotal(counts);
  const sign = kind === 'surplus' ? 1 : -1;
  const overCounts =
    sign < 0 &&
    DENOMINATIONS.some((d) => (counts[String(d)] || 0) > (props.drawer[String(d)] || 0));
  const kindLabel = { expense: '経費支出', shortage: '現金不足', surplus: '現金余剰' }[kind];
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>調整（経費・現金過不足）</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FormControl fullWidth size="small">
            <InputLabel>種別</InputLabel>
            <Select label="種別" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <MenuItem value="expense">経費支出（レジから出す・負担者の配分が減る）</MenuItem>
              <MenuItem value="shortage">現金不足（実物が台帳より少ない・負担者の配分が減る）</MenuItem>
              <MenuItem value="surplus">現金余剰（実物が台帳より多い・対象者の配分が増える）</MenuItem>
            </Select>
          </FormControl>
          <UserSelect users={props.users} value={target} onChange={setTarget} label="負担者／対象ユーザー" />
          <CountsEditor
            label="対象の金種"
            value={counts}
            onChange={setCounts}
            maxCounts={sign < 0 ? props.drawer : undefined}
          />
          <TextField label="メモ（任意）" value={note} onChange={(e) => setNote(e.target.value)} size="small" />
          {overCounts && <Alert severity="error">レジ内にない金種が含まれています</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={total <= 0 || overCounts}
          onClick={() => {
            const delta: Counts = {};
            for (const d of DENOMINATIONS) delta[String(d)] = sign * (counts[String(d)] || 0);
            props.onConfirm({
              id: newId(), type: 'adjust', createdAt: Date.now(), actor: props.actor,
              target, deltaCounts: delta, amount: sign * total,
              note: note ? `${kindLabel}: ${note}` : kindLabel,
            });
          }}
        >
          調整を記録（{yen(sign * total)}）
        </Button>
      </DialogActions>
    </Dialog>
  );
}


function TransferDialog(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  agg: Aggregate;
  fromMode: ModeId;
  /** 受け渡し先の候補モードと、そのイベント一覧（先頭がデフォルト） */
  counterparts: { mode: ModeId; events: EventInfo[] }[];
  onClose: () => void;
  onConfirm: (
    target: string,
    counts: Counts,
    toMode: ModeId,
    toEvent: EventInfo,
    note: string,
  ) => void;
  /** 精算画面から開く場合の初期値（対象ユーザー固定・提案金種入り） */
  settlement?: { target: string; counts: Counts };
}) {
  const [target, setTarget] = useState(
    props.settlement?.target ??
      (props.users.includes(props.actor) ? props.actor : props.users[0] ?? props.actor),
  );
  const [amount, setAmount] = useState(
    props.settlement ? countsTotal(props.settlement.counts) : 0,
  );
  const [manual, setManual] = useState(!!props.settlement);
  const [manualCounts, setManualCounts] = useState<Counts>(
    props.settlement ? normalizeCounts(props.settlement.counts) : emptyCounts(),
  );
  const [toMode, setToMode] = useState<ModeId>(
    props.counterparts[0]?.mode ?? props.fromMode,
  );
  const counterpart =
    props.counterparts.find((c) => c.mode === toMode) ?? props.counterparts[0];
  const counterpartEvents = counterpart?.events ?? [];
  const [toEventId, setToEventId] = useState(counterpartEvents[0]?.id ?? '');
  const [note, setNote] = useState(props.settlement ? '精算支払い' : '');
  const withdrawable = props.agg.users[target]?.withdrawable ?? 0;
  const allocation = props.agg.users[target]?.allocation ?? 0;
  const suggestion = useMemo(
    () => (amount > 0 ? makeChange(amount, props.drawer) : null),
    [amount, props.drawer],
  );
  const actual = manual ? manualCounts : suggestion ?? emptyCounts();
  const actualTotal = countsTotal(actual);
  const overCounts = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) > (props.drawer[String(d)] || 0),
  );
  const toEvent = counterpartEvents.find((e) => e.id === toEventId) ?? null;
  // 精算支払いでは金種差額で配分額より多く渡すこともあるため上限チェックを外し、
  // 差額は配分残高（未払い／渡し過ぎ）として残す
  const canConfirm =
    amount > 0 && (props.settlement || amount <= withdrawable) &&
    actualTotal === amount && !overCounts &&
    (suggestion !== null || manual) && toEvent !== null && counterpart !== undefined;
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        {props.settlement ? '配分を他モードへ受け渡し' : '他モードへ受け渡し'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            {MODES[props.fromMode].label}のこのイベントから、相手モードのイベントへ現金を渡します。
            送出側では出金と同様に配分・レジ金が減り、受入側では準備金投入と同様に
            対象ユーザーの配分・レジ金が増えます（両モードにペアで記録）。
          </Alert>
          <FormControl fullWidth size="small">
            <InputLabel>相手モード</InputLabel>
            <Select
              label="相手モード"
              value={toMode}
              onChange={(e) => {
                const next = e.target.value as ModeId;
                setToMode(next);
                const nextEvents =
                  props.counterparts.find((c) => c.mode === next)?.events ?? [];
                setToEventId(nextEvents[0]?.id ?? '');
              }}
            >
              {props.counterparts.map((c) => (
                <MenuItem key={c.mode} value={c.mode}>{MODES[c.mode].label}</MenuItem>
              ))}
            </Select>
          </FormControl>
          {counterpartEvents.length === 0 ? (
            <Alert severity="error">
              {MODES[toMode].label}にイベントがまだありません。先にそのモードで
              イベントを作成してください（受け入れ先が無いため記録できません）。
            </Alert>
          ) : (
            <FormControl fullWidth size="small">
              <InputLabel>受け入れ先イベント（{MODES[toMode].label}）</InputLabel>
              <Select
                label={`受け入れ先イベント（${MODES[toMode].label}）`}
                value={toEventId}
                onChange={(e) => setToEventId(e.target.value)}
              >
                {counterpartEvents.map((ev) => (
                  <MenuItem key={ev.id} value={ev.id}>{ev.name}（{ev.date}）</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
          <UserSelect
            users={props.users}
            value={target}
            onChange={setTarget}
            label="配分を受け取る人（対象ユーザー）"
            disabled={!!props.settlement}
          />
          <Alert severity="info">
            {target} のこのイベントでの{props.settlement ? '配分残高' : '出金可能額（準備金＋売上−出金＋調整＋受入−送出）'}:{' '}
            <b>{yen(props.settlement ? allocation : withdrawable)}</b>
          </Alert>
          {props.settlement && amount !== allocation && (
            <Alert severity="warning">
              配分残高 {yen(allocation)} に対して {yen(amount)} を渡します。
              差額 {yen(Math.abs(amount - allocation))} は
              {amount < allocation
                ? '未払いの配分残高としてこのモードに残ります（後で追加で渡せます）。'
                : '渡し過ぎとして配分残高に残ります（後渡しで調整してください）。'}
            </Alert>
          )}
          <TextField
            label="受け渡し額（円）"
            type="number"
            value={amount || ''}
            onChange={(e) => { setAmount(Math.max(0, Math.trunc(Number(e.target.value)) || 0)); setManual(false); }}
            inputProps={{ min: 0 }}
          />
          {!props.settlement && amount > withdrawable && (
            <Alert severity="error">出金可能額を超えています</Alert>
          )}
          {amount > 0 && (props.settlement || amount <= withdrawable) && suggestion !== null && !manual && (
            <>
              <Typography variant="subtitle2">金種の提案</Typography>
              <DenomChips counts={suggestion} />
            </>
          )}
          {amount > 0 && suggestion === null && !manual && (
            <Alert severity="error">レジ内の金種ではちょうど作れません。手動で指定してください。</Alert>
          )}
          <FormControlLabel
            control={
              <Switch
                checked={manual}
                onChange={(e) => {
                  setManual(e.target.checked);
                  if (e.target.checked) setManualCounts(suggestion ?? manualCounts);
                }}
              />
            }
            label="金種を手動で指定"
          />
          {manual && (
            <CountsEditor
              label={props.settlement ? '渡す金種（精算の提案が入っています）' : '渡す金種'}
              value={manualCounts}
              onChange={(c) => { setManualCounts(c); setAmount(countsTotal(c)); }}
              maxCounts={props.drawer}
            />
          )}
          {manual && actualTotal !== amount && (
            <Alert severity="warning">金種の合計（{yen(actualTotal)}）が受け渡し額と一致していません</Alert>
          )}
          {overCounts && <Alert severity="error">レジ内にない金種が含まれています</Alert>}
          <TextField label="メモ（任意）" value={note} onChange={(e) => setNote(e.target.value)} size="small" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={!canConfirm}
          onClick={() =>
            toEvent && counterpart &&
            props.onConfirm(target, normalizeCounts(actual), counterpart.mode, toEvent, note)
          }
        >
          {yen(amount)} を受け渡す
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ItemDialog(props: {
  users: string[];
  actor: string;
  initial: Item | null;
  onClose: () => void;
  onSave: (item: Item) => void;
}) {
  const [name, setName] = useState(props.initial?.name ?? '');
  const [price, setPrice] = useState(props.initial?.price ?? 1000);
  const [unlimited, setUnlimited] = useState(props.initial?.stock === null);
  const [stock, setStock] = useState(props.initial?.stock ?? 10);
  const [recipient, setRecipient] = useState(props.initial?.recipient ?? props.actor);
  const valid = name.trim().length > 0 && price >= 0 && (unlimited || stock >= 0);
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>{props.initial ? '頒布物を編集' : '頒布物を登録'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="名称" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField
            label="価格（円）" type="number" value={price}
            onChange={(e) => setPrice(Math.max(0, Math.trunc(Number(e.target.value)) || 0))}
            inputProps={{ min: 0 }}
          />
          <FormControlLabel
            control={<Checkbox checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />}
            label="在庫無制限"
          />
          {!unlimited && (
            <TextField
              label="在庫数（初期在庫）" type="number" value={stock}
              onChange={(e) => setStock(Math.max(0, Math.trunc(Number(e.target.value)) || 0))}
              inputProps={{ min: 0 }}
            />
          )}
          <UserSelect users={props.users} value={recipient} onChange={setRecipient} label="売上を受け取る人" />
          {props.initial && (
            <Alert severity="info">価格・受取人の変更は過去の売上には遡及しません。</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={!valid}
          onClick={() =>
            props.onSave({
              id: props.initial?.id ?? newId(),
              name: name.trim(),
              price,
              stock: unlimited ? null : stock,
              recipient,
              archived: props.initial?.archived ?? false,
              updatedAt: Date.now(),
              updatedBy: props.actor,
            })
          }
        >
          保存
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EventDialog(props: {
  events: EventInfo[];
  sharedCatalog: boolean;
  onClose: () => void;
  onCreate: (name: string, date: string, copyFromId: string | null) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [copyFrom, setCopyFrom] = useState<string>('');
  const copyData = copyFrom ? getEventData(copyFrom) : null;
  const copyCount = copyFrom ? getItemsOf(copyFrom).filter((i) => !i.archived).length : 0;
  const copyLoading = copyFrom !== '' && copyData !== null && !copyData.loaded;
  return (
    <Dialog open onClose={props.onClose} fullWidth maxWidth="sm">
      <DialogTitle>イベントを作成</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="イベント名（例: C109）" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="日付" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
          {props.sharedCatalog ? (
            <Alert severity="info">
              頒布物一覧は統括部と関西支部で共通（共有カタログ）のため、
              イベント作成時のコピーは不要です。在庫の残数はこのイベントの
              売上から別々に計算されます。
            </Alert>
          ) : (
          <FormControl fullWidth size="small">
            <InputLabel>頒布物をコピーする元イベント（任意）</InputLabel>
            <Select
              label="頒布物をコピーする元イベント（任意）"
              value={copyFrom}
              onChange={(e) => setCopyFrom(e.target.value)}
            >
              <MenuItem value="">コピーしない</MenuItem>
              {props.events.map((ev) => (
                <MenuItem key={ev.id} value={ev.id}>{ev.name}（{ev.date}）</MenuItem>
              ))}
            </Select>
          </FormControl>
          )}
          {!props.sharedCatalog && copyFrom && (
            <Alert severity="info">
              {copyLoading ? '頒布物を読み込み中…' : `${copyCount}件の頒布物をコピーします（在庫数は登録値のまま）。`}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>キャンセル</Button>
        <Button
          variant="contained"
          disabled={!name.trim() || !date || copyLoading}
          onClick={() => props.onCreate(name.trim(), date, copyFrom || null)}
        >
          作成
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------- 本体 ----------------

type SetupStep = 'mode' | 'user' | 'event' | null;
type TabId = 'register' | 'items' | 'cash' | 'history' | 'summary';

export default function App() {
  useStoreTick();
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem(DARK_KEY);
      if (saved !== null) return saved === '1';
    } catch { /* ignore */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  const [selection, setSelectionState] = useState<Selection>(loadSelection);
  const [setupStep, setSetupStep] = useState<SetupStep>(null);
  const [tab, setTab] = useState<TabId>('register');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [snackbar, setSnackbar] = useState('');
  const [wakeLock, setWakeLock] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  // 精算画面からの配分支払い（本人へ出金／他モードへ受け渡し）
  const [settlementPay, setSettlementPay] = useState<{
    user: string;
    counts: Counts;
    method: 'withdraw' | 'transfer';
  } | null>(null);
  const [itemDialog, setItemDialog] = useState<Item | 'new' | null>(null);
  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<LedgerEntry | null>(null);
  const [userManageOpen, setUserManageOpen] = useState(false);
  const [userNameDialog, setUserNameDialog] = useState<{
    target: UserInfo | null;
    selectAfter: boolean;
  } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const isTablet = useMediaQuery('(min-width:900px)');

  useWakeLock(wakeLock);

  const { mode } = selection;
  const scheme = MODE_SCHEMES[mode ?? 'yakiri'][dark ? 'dark' : 'light'];

  const toggleDark = () => {
    const next = !dark;
    setDark(next);
    try { localStorage.setItem(DARK_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };

  // M3 / M3 Expressive 仕様に沿ったテーマ。
  // シェイプスケール: extra-small 4 / small 8 / medium 12 / large 16 /
  // extra-large 28 / full。タイプスケールは M3 の display〜label を対応付け。
  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode: dark ? 'dark' : 'light',
          primary: {
            main: scheme.primary,
            light: scheme.primaryContainer,
            dark: scheme.onPrimaryContainer,
            contrastText: scheme.onPrimary,
          },
          secondary: {
            main: scheme.secondary,
            light: scheme.secondaryContainer,
            dark: scheme.onSecondaryContainer,
            contrastText: scheme.onSecondary,
          },
          error: {
            main: scheme.error,
            light: scheme.errorContainer,
            dark: scheme.onErrorContainer,
            contrastText: scheme.onError,
          },
          background: { default: scheme.surface, paper: scheme.surfaceContainerLow },
          text: { primary: scheme.onSurface, secondary: scheme.onSurfaceVariant },
          divider: scheme.outlineVariant,
          // M3 状態レイヤー: hover 8% / focus 10% / pressed 10% / disabled content 38%
          action: {
            hoverOpacity: 0.08,
            focusOpacity: 0.1,
            selectedOpacity: 0.08,
            activatedOpacity: 0.1,
            disabledOpacity: 0.38,
          },
        },
        typography: {
          fontFamily:
            '"Roboto","Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic UI",sans-serif',
          // M3 タイプスケール（サイズ/行高）。見出しは emphasized 相当の太さ
          h1: { fontSize: 57, lineHeight: '64px', fontWeight: 400 },
          h2: { fontSize: 45, lineHeight: '52px', fontWeight: 400 },
          h3: { fontSize: 36, lineHeight: '44px', fontWeight: 400 },
          h4: { fontSize: 32, lineHeight: '40px', fontWeight: 700 },
          h5: { fontSize: 28, lineHeight: '36px', fontWeight: 700 },
          h6: { fontSize: 24, lineHeight: '32px', fontWeight: 700 },
          subtitle1: { fontSize: 16, lineHeight: '24px', fontWeight: 500 },
          subtitle2: { fontSize: 14, lineHeight: '20px', fontWeight: 500 },
          body1: { fontSize: 16, lineHeight: '24px' },
          body2: { fontSize: 14, lineHeight: '20px' },
          caption: { fontSize: 12, lineHeight: '16px' },
          button: { fontSize: 14, lineHeight: '20px', fontWeight: 500, letterSpacing: '0.1px' },
          overline: { fontSize: 11, lineHeight: '16px', fontWeight: 500, letterSpacing: '0.5px' },
        },
        shape: { borderRadius: 12 },
        components: {
          MuiCssBaseline: {
            styleOverrides: {
              body: {
                backgroundColor: scheme.surface,
                minHeight: '100dvh',
                fontVariantNumeric: 'tabular-nums',
                WebkitTapHighlightColor: 'transparent',
              },
              '@media (prefers-reduced-motion: reduce)': {
                '*, *::before, *::after': {
                  transitionDuration: '0.01ms !important',
                  animationDuration: '0.01ms !important',
                },
              },
            },
          },
          // カード: shape medium(12)。filled は surface-container-low 相当
          MuiCard: {
            styleOverrides: {
              root: {
                backgroundImage: 'none',
                backgroundColor: scheme.surfaceContainerLow,
                borderRadius: 12,
                boxShadow: 'none',
                transition: `border-radius 300ms ${EASING_SPRING}, background-color 200ms ${EASING_STANDARD}`,
              },
            },
          },
          MuiPaper: {
            styleOverrides: {
              root: {
                backgroundImage: 'none',
                backgroundColor: scheme.surfaceContainerLow,
                borderRadius: 12,
              },
              outlined: { borderColor: scheme.outlineVariant },
            },
          },
          // ボタン: shape full、高さ40（Expressive small）。sizeLarge は medium 56
          MuiButton: {
            styleOverrides: {
              root: {
                borderRadius: 999,
                minHeight: 40,
                padding: '10px 24px',
                textTransform: 'none',
                boxShadow: 'none',
                transition: `background-color 100ms ${EASING_STANDARD}, box-shadow 100ms ${EASING_STANDARD}, border-radius 300ms ${EASING_SPRING}`,
                '&:hover': { boxShadow: 'none' },
                '&:active': { borderRadius: 16 },
              },
              contained: {
                '&:hover': {
                  backgroundColor: scheme.primary,
                  boxShadow:
                    '0 1px 2px rgba(0,0,0,0.3), 0 1px 3px 1px rgba(0,0,0,0.15)',
                },
              },
              outlined: {
                borderColor: scheme.outline,
                color: scheme.primary,
                '&:hover': {
                  borderColor: scheme.outline,
                  backgroundColor: `color-mix(in srgb, ${scheme.primary} 8%, transparent)`,
                },
              },
              text: {
                padding: '10px 12px',
                '&:hover': {
                  backgroundColor: `color-mix(in srgb, ${scheme.primary} 8%, transparent)`,
                },
              },
              sizeLarge: { minHeight: 56, padding: '16px 24px', fontSize: 16 },
              sizeSmall: { minHeight: 40, padding: '10px 16px' },
            },
          },
          // チップ: 高さ32、shape small(8)
          MuiChip: {
            styleOverrides: {
              root: {
                height: 32,
                borderRadius: 8,
                fontSize: 14,
                fontWeight: 500,
                backgroundColor: scheme.surfaceContainerLow,
                color: scheme.onSurfaceVariant,
                border: `1px solid ${scheme.outlineVariant}`,
              },
              colorPrimary: {
                backgroundColor: scheme.primaryContainer,
                color: scheme.onPrimaryContainer,
                border: 'none',
              },
              colorSecondary: {
                backgroundColor: scheme.secondaryContainer,
                color: scheme.onSecondaryContainer,
                border: 'none',
              },
              colorError: {
                backgroundColor: scheme.errorContainer,
                color: scheme.onErrorContainer,
                border: 'none',
              },
              sizeSmall: { height: 32, fontSize: 14 },
              label: { paddingLeft: 12, paddingRight: 12 },
              icon: { marginLeft: 8, fontSize: 18 },
            },
          },
          // 小型トップアプリバー: 高さ64、surface、タイトル title-large
          MuiAppBar: {
            styleOverrides: {
              root: {
                backgroundImage: 'none',
                backgroundColor: scheme.surface,
                color: scheme.onSurface,
                boxShadow: 'none',
                borderBottom: `1px solid ${scheme.outlineVariant}`,
              },
            },
          },
          MuiToolbar: {
            styleOverrides: { root: { minHeight: 64, paddingLeft: 16, paddingRight: 16 } },
          },
          // ダイアログ: shape extra-large(28)、surface-container-high、
          // 画面高を超えたら内容だけスクロール（タイトル/アクション固定）
          MuiDialog: {
            styleOverrides: {
              root: {
                '& .MuiBackdrop-root': { backgroundColor: 'rgba(0,0,0,0.32)' },
              },
              paper: {
                backgroundColor: scheme.surfaceContainerHigh,
                borderRadius: 28,
                margin: 16,
                width: 'calc(100% - 32px)',
                maxHeight: 'calc(100dvh - 32px)',
                boxShadow:
                  '0 1px 3px rgba(0,0,0,0.3), 0 4px 8px 3px rgba(0,0,0,0.15)',
              },
            },
          },
          MuiDialogTitle: {
            styleOverrides: {
              root: {
                flexShrink: 0,
                padding: '24px 24px 16px',
                fontSize: 24,
                lineHeight: '32px',
                fontWeight: 400,
              },
            },
          },
          MuiDialogContent: {
            styleOverrides: {
              root: {
                flex: '1 1 auto',
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                padding: '0 24px',
              },
            },
          },
          MuiDialogActions: {
            styleOverrides: {
              root: {
                flexShrink: 0,
                padding: '24px',
                paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
                gap: 8,
                flexWrap: 'wrap',
              },
            },
          },
          // メニュー: shape extra-small(4)、surface-container、項目高さ48。
          // 項目が多い場合は画面内に収めてスクロール
          MuiMenu: {
            styleOverrides: {
              paper: {
                backgroundColor: scheme.surfaceContainer,
                borderRadius: 4,
                maxHeight: 'min(480px, calc(100dvh - 32px))',
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                boxShadow:
                  '0 1px 2px rgba(0,0,0,0.3), 0 2px 6px 2px rgba(0,0,0,0.15)',
              },
              list: { padding: '8px 0' },
            },
          },
          MuiPopover: {
            styleOverrides: {
              paper: {
                backgroundColor: scheme.surfaceContainer,
                borderRadius: 4,
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto',
              },
            },
          },
          MuiMenuItem: {
            styleOverrides: {
              root: {
                minHeight: 48,
                padding: '0 12px',
                fontSize: 16,
                lineHeight: '24px',
                whiteSpace: 'normal',
                overflowWrap: 'anywhere',
                '&:hover': {
                  backgroundColor: `color-mix(in srgb, ${scheme.onSurface} 8%, transparent)`,
                },
                '&.Mui-selected': {
                  backgroundColor: scheme.secondaryContainer,
                  color: scheme.onSecondaryContainer,
                  '&:hover': {
                    backgroundColor: scheme.secondaryContainer,
                  },
                },
              },
            },
          },
          MuiSelect: {
            defaultProps: {
              MenuProps: {
                PaperProps: {
                  sx: {
                    maxHeight: 'min(480px, calc(100dvh - 32px))',
                    overflowY: 'auto',
                  },
                },
                marginThreshold: 16,
              },
            },
            styleOverrides: {
              root: { minHeight: 56 },
              select: { display: 'flex', alignItems: 'center' },
            },
          },
          // テキストフィールド（outlined）: shape extra-small(4)、高さ56
          MuiOutlinedInput: {
            styleOverrides: {
              root: {
                borderRadius: 4,
                minHeight: 56,
                '& .MuiOutlinedInput-notchedOutline': { borderColor: scheme.outline },
                '&:hover .MuiOutlinedInput-notchedOutline': {
                  borderColor: scheme.onSurface,
                },
                '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
                  borderColor: scheme.primary,
                  borderWidth: 2,
                },
              },
              input: { padding: '16px' },
              sizeSmall: { minHeight: 48 },
            },
          },
          MuiInputLabel: {
            styleOverrides: {
              root: { color: scheme.onSurfaceVariant, '&.Mui-focused': { color: scheme.primary } },
            },
          },
          // リスト: 1行56 / 2行72、左右パディング16
          MuiList: { styleOverrides: { root: { padding: '8px 0' } } },
          MuiListItem: {
            styleOverrides: {
              root: { minHeight: 56, paddingLeft: 16, paddingRight: 16 },
            },
          },
          MuiListItemText: {
            styleOverrides: {
              primary: { fontSize: 16, lineHeight: '24px' },
              secondary: { fontSize: 14, lineHeight: '20px', color: scheme.onSurfaceVariant },
            },
          },
          MuiIconButton: {
            styleOverrides: {
              root: {
                width: 48,
                height: 48,
                color: scheme.onSurfaceVariant,
                '&:hover': {
                  backgroundColor: `color-mix(in srgb, ${scheme.onSurfaceVariant} 8%, transparent)`,
                },
              },
              sizeSmall: { width: 40, height: 40 },
            },
          },
          MuiCardActionArea: {
            styleOverrides: {
              root: {
                transition: `background-color 100ms ${EASING_STANDARD}`,
                '&:hover .MuiCardActionArea-focusHighlight': { opacity: 0.08 },
              },
            },
          },
          MuiAlert: {
            styleOverrides: {
              root: { borderRadius: 12, padding: '12px 16px', alignItems: 'center' },
              standardInfo: {
                backgroundColor: scheme.secondaryContainer,
                color: scheme.onSecondaryContainer,
              },
              standardWarning: {
                backgroundColor: scheme.tertiaryContainer,
                color: scheme.onTertiaryContainer,
              },
              standardError: {
                backgroundColor: scheme.errorContainer,
                color: scheme.onErrorContainer,
              },
            },
          },
          // スナックバー: inverse-surface、shape extra-small(4)、高さ48
          MuiSnackbar: {
            styleOverrides: {
              root: {
                left: 16,
                right: 16,
                bottom: 'calc(96px + env(safe-area-inset-bottom))',
                '@media (min-width:900px)': { bottom: 16, right: 'auto' },
              },
            },
          },
          MuiSnackbarContent: {
            styleOverrides: {
              root: {
                backgroundColor: scheme.inverseSurface,
                color: scheme.inverseOnSurface,
                borderRadius: 4,
                minHeight: 48,
                padding: '14px 16px',
                fontSize: 14,
                lineHeight: '20px',
                boxShadow:
                  '0 1px 2px rgba(0,0,0,0.3), 0 2px 6px 2px rgba(0,0,0,0.15)',
              },
            },
          },
          // スイッチ: トラック52x32、サム16（選択時24）
          MuiSwitch: {
            styleOverrides: {
              root: { width: 52, height: 32, padding: 0 },
              switchBase: {
                padding: 8,
                '&.Mui-checked': {
                  transform: 'translateX(20px)',
                  color: scheme.onPrimary,
                  '& + .MuiSwitch-track': {
                    backgroundColor: scheme.primary,
                    opacity: 1,
                    border: 'none',
                  },
                  '& .MuiSwitch-thumb': { width: 24, height: 24 },
                },
              },
              thumb: {
                width: 16,
                height: 16,
                marginTop: 4,
                marginLeft: 4,
                backgroundColor: scheme.outline,
                boxShadow: 'none',
                transition: `all 200ms ${EASING_EMPHASIZED}`,
              },
              track: {
                borderRadius: 999,
                backgroundColor: scheme.surfaceContainerHighest,
                border: `2px solid ${scheme.outline}`,
                opacity: 1,
              },
            },
          },
          MuiCheckbox: {
            styleOverrides: {
              root: { width: 48, height: 48, color: scheme.onSurfaceVariant },
            },
          },
          MuiDivider: {
            styleOverrides: { root: { borderColor: scheme.outlineVariant } },
          },
          MuiTooltip: {
            styleOverrides: {
              tooltip: {
                backgroundColor: scheme.inverseSurface,
                color: scheme.inverseOnSurface,
                borderRadius: 4,
                fontSize: 12,
                lineHeight: '16px',
                padding: '4px 8px',
              },
            },
          },
        },
      }),
    [dark, scheme],
  );

  const setSelection = (next: Selection) => {
    setSelectionState(next);
    try {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
  };

  const { user, eventId } = selection;
  // 全モードを購読しておく（モード選択画面のユーザー表示と初期化のため）
  const usersByMode: Record<ModeId, ReturnType<typeof getUsers>> = {
    maku: getUsers('maku'),
    yakiri: getUsers('yakiri'),
    'yakiri-kansai': getUsers('yakiri-kansai'),
  };
  const usersState = mode ? usersByMode[mode] : { users: [], loaded: false };
  const savedUserNames = usersState.users.map((u) => u.name);
  const isYakiri = mode !== null && usesSharedCatalog(mode);
  // 受け渡し・未受け渡し残高の対象は自モード以外の全モード。
  // 矢切ペアの相手支部を先頭に置き、従来のデフォルトを保つ
  const otherModes: ModeId[] = mode
    ? ALL_MODES.filter((m) => m !== mode).sort(
        (a, b) =>
          Number(usesSharedCatalog(mode) && usesSharedCatalog(b)) -
          Number(usesSharedCatalog(mode) && usesSharedCatalog(a)),
      )
    : [];
  // ユーザー名の重複判定は全モード∪で行う
  // （台帳・共有カタログは名前文字列参照のため、モードを跨いだ同名は混線する）
  const allSavedNames = unionNames(
    ...ALL_MODES.map((m) => usersByMode[m].users.map((u) => u.name)),
  );
  const eventsState = mode ? getEvents(mode) : { events: [], loaded: false };
  const currentEvent = eventsState.events.find((e) => e.id === eventId) ?? null;
  const eventData = eventId
    ? getEventData(eventId, mode ?? undefined)
    : { items: [], entries: [], loaded: false };
  // 他モードのイベント別配分（未受け渡し残高の可視化用）
  const otherModeAggregates = otherModes.map((m) => {
    const savedNames = usersByMode[m].users.map((u) => u.name);
    const aggregates = getEvents(m).events
      .filter((e) => !e.archived)
      .map((ev) => {
        const data = getEventData(ev.id, m);
        const names = collectUserNames(savedNames, data.items, data.entries);
        return { event: ev, agg: aggregate(data.entries, names) };
      });
    return { mode: m, aggregates, latest: aggregates[0] ?? null };
  });
  // 集計・精算・各種選択肢は「保存済みユーザー ∪ 台帳/頒布物に現れる名前」で行い、
  // 改名伝播漏れや旧名エントリがあっても金額が消えないようにする
  const users = collectUserNames(savedUserNames, eventData.items, eventData.entries);
  const dialogUsers = user && !users.includes(user) ? [...users, user] : users;
  // 頒布物の受取人は、矢切では両支部∪（委託頒布の共有ユーザー含む）、
  // maku では自モードのユーザーから選べる
  const recipientUsers = isYakiri
    ? unionNames(
        usersByMode.yakiri.users.map((u) => u.name),
        usersByMode['yakiri-kansai'].users.map((u) => u.name),
        dialogUsers,
      )
    : dialogUsers;
  // 受け渡しの対象ユーザーは全モード∪から選べる
  const transferUsers = unionNames(allSavedNames, dialogUsers);
  const transferCounterparts = otherModeAggregates.map(({ mode: m, aggregates }) => ({
    mode: m,
    events: aggregates.map((a) => a.event),
  }));

  // 他端末で自分が改名されていたら、保存済み選択を新名へ追随させる
  useEffect(() => {
    if (!mode || !user || !usersState.loaded) return;
    if (savedUserNames.includes(user)) return;
    const renamed = usersState.users.find((u) => (u.previousNames ?? []).includes(user));
    if (renamed) {
      setSelection({ mode, user: renamed.name, eventId });
      setSnackbar(`ユーザー名が「${renamed.name}」に変更されました`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, user, eventId, usersState.loaded, JSON.stringify(usersState.users)]);
  const agg = useMemo(
    () => aggregate(eventData.entries, users),
    // eventData は毎レンダー新しい参照になるため entries の中身で判定する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(eventData.entries), users.join(',')],
  );

  const effectiveStep: SetupStep =
    setupStep ??
    (!mode ? 'mode' : !user ? 'user' : !eventId || (eventsState.loaded && !currentEvent) ? 'event' : null);

  const cartLines: SaleLine[] = Object.entries(cart)
    .map(([itemId, qty]) => {
      const item = eventData.items.find((i) => i.id === itemId);
      if (!item || qty <= 0) return null;
      return { itemId, name: item.name, price: item.price, qty, recipient: item.recipient };
    })
    .filter((l): l is SaleLine => l !== null);
  const cartTotal = cartLines.reduce((s, l) => s + l.price * l.qty, 0);
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);

  const addToCart = (item: Item) => {
    const remaining = remainingStock(item, agg);
    const current = cart[item.id] ?? 0;
    if (remaining !== null && current >= remaining) {
      setSnackbar('在庫が足りません');
      return;
    }
    setCart({ ...cart, [item.id]: current + 1 });
  };
  const setCartQty = (itemId: string, qty: number) => {
    const next = { ...cart };
    if (qty <= 0) delete next[itemId];
    else next[itemId] = qty;
    setCart(next);
  };

  const addUser = async (name: string, selectAfter: boolean) => {
    if (!mode) return;
    const now = Date.now();
    const info: UserInfo = {
      id: newId(),
      name,
      sortOrder: usersState.users.reduce((m, u) => Math.max(m, u.sortOrder), -1) + 1,
      createdAt: now,
      updatedAt: now,
      updatedBy: user ?? name,
    };
    writeUser(mode, info);
    setSnackbar(`ユーザー「${name}」を追加しました`);
    if (selectAfter) {
      setSelection({ mode, user: name, eventId: selection.eventId });
      setSetupStep(currentEvent ? null : 'event');
    }
  };

  const renameUser = async (target: UserInfo, newName: string) => {
    if (!mode) return;
    const actor = user === target.name ? newName : user ?? newName;
    const { rewritten } = await renameUserInStore(mode, target, newName, actor);
    if (user === target.name) {
      setSelection({ mode, user: newName, eventId });
    }
    setSnackbar(
      `「${target.name}」を「${newName}」に変更しました（関連記録${rewritten}件を更新）`,
    );
  };

  const createEvent = (name: string, date: string, copyFromId: string | null) => {
    if (!mode || !user) return;
    const ev: EventInfo = {
      id: newId(), name, date, createdAt: Date.now(), createdBy: user,
    };
    writeEvent(mode, ev);
    if (copyFromId && !usesSharedCatalog(mode)) {
      for (const item of getItemsOf(copyFromId, mode).filter((i) => !i.archived)) {
        writeItem(ev.id, {
          ...item, id: newId(), updatedAt: Date.now(), updatedBy: user,
        }, mode);
      }
    }
    setSelection({ mode, user, eventId: ev.id });
    setEventDialogOpen(false);
    setSetupStep(null);
    setCart({});
    setSnackbar(`イベント「${name}」を作成しました`);
  };

  const downloadCsv = () => {
    const csv = ledgerToCsv(eventData.entries, agg.cancelledIds);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-${currentEvent?.name ?? 'event'}-${currentEvent?.date ?? ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const settlement = useMemo(() => {
    const targets: Record<string, number> = {};
    for (const u of users) targets[u] = agg.users[u]?.allocation ?? 0;
    return settleAllocation(targets, agg.drawer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(agg.drawer), JSON.stringify(agg.users), users.join(',')]);

  const progress = settlementProgress(agg);

  // ---------- セットアップ画面 ----------
  const setupSteps: { id: SetupStep; label: string }[] = [
    { id: 'mode', label: 'モード' },
    { id: 'user', label: 'ユーザー' },
    { id: 'event', label: 'イベント' },
  ];
  const renderSetup = () => (
    <Container
      maxWidth="md"
      sx={{
        pt: 'max(32px, env(safe-area-inset-top))',
        pb: 'max(32px, env(safe-area-inset-bottom))',
        px: { xs: 2, sm: 3 },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="h5" sx={{ flex: 1 }}>コミケレジ</Typography>
        <Tooltip title="ダークモード切替">
          <IconButton onClick={toggleDark}>
            {dark ? <LightModeIcon /> : <DarkModeIcon />}
          </IconButton>
        </Tooltip>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 2, mb: 3 }} flexWrap="wrap" useFlexGap>
        {setupSteps.map((s, i) => {
          const active = effectiveStep === s.id;
          return (
            <Chip
              key={s.id}
              label={`${i + 1}. ${s.label}`}
              color={active ? 'secondary' : 'default'}
              sx={{
                transition: `background-color 200ms ${EASING_STANDARD}, border-radius 300ms ${EASING_SPRING}`,
                borderRadius: active ? '999px' : '8px',
              }}
            />
          );
        })}
      </Stack>
      {isDemo && <Alert severity="warning" sx={{ mb: 2 }}>デモモード（本番DBには接続しません）</Alert>}
      {effectiveStep === 'mode' && (
        <>
          <Typography variant="h6" gutterBottom>動作モードを選択</Typography>
          <Grid container spacing={2}>
            {(Object.keys(MODES) as ModeId[]).map((m) => {
              const ModeIcon = MODE_ICONS[m];
              const mScheme = MODE_SCHEMES[m][dark ? 'dark' : 'light'];
              const selected = m === mode;
              return (
                <Grid key={m} size={{ xs: 12, sm: 4 }}>
                  <Card
                    variant="outlined"
                    sx={{
                      height: '100%',
                      borderRadius: selected ? '28px' : '12px',
                      borderColor: selected ? mScheme.primary : scheme.outlineVariant,
                      borderWidth: selected ? 2 : 1,
                      backgroundColor: selected
                        ? mScheme.primaryContainer
                        : scheme.surfaceContainerLow,
                    }}
                  >
                    <CardActionArea
                      sx={{ height: '100%' }}
                      onClick={() => {
                        if (m === mode && user) {
                          setSetupStep(currentEvent ? null : 'event');
                        } else {
                          setSelection({ mode: m, user: null, eventId: null });
                          setSetupStep('user');
                          setCart({});
                        }
                      }}
                    >
                      <CardContent sx={{ p: 3 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                          <Box
                            sx={{
                              width: 56,
                              height: 56,
                              borderRadius: '999px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: selected
                                ? mScheme.primary
                                : mScheme.primaryContainer,
                              color: selected
                                ? mScheme.onPrimary
                                : mScheme.onPrimaryContainer,
                              transition: `background-color 200ms ${EASING_STANDARD}`,
                            }}
                          >
                            <ModeIcon />
                          </Box>
                          {selected ? (
                            <CheckCircleIcon sx={{ color: mScheme.primary }} />
                          ) : (
                            <ChevronRightIcon sx={{ color: scheme.onSurfaceVariant }} />
                          )}
                        </Stack>
                        <Typography
                          sx={{
                            mt: 2,
                            fontSize: 22,
                            lineHeight: '28px',
                            fontWeight: 700,
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {MODES[m].label}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                          {MODE_SCHEMES[m].description}
                        </Typography>
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
                          {usersByMode[m].users.map((u) => (
                            <Chip key={u.id} size="small" label={u.name} />
                          ))}
                        </Stack>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                </Grid>
              );
            })}
          </Grid>
        </>
      )}
      {effectiveStep === 'user' && mode && (
        <>
          <Typography variant="h6" sx={{ overflowWrap: 'anywhere' }}>
            ユーザーを選択
          </Typography>
          <Typography variant="body2" color="text.secondary" gutterBottom sx={{ overflowWrap: 'anywhere' }}>
            {MODES[mode].label}
          </Typography>
          <Grid container spacing={2} sx={{ mt: 1 }}>
            {usersState.users.map((u) => {
              const selected = u.name === user;
              return (
                <Grid key={u.id} size={{ xs: 6, sm: 4 }}>
                  <Card
                    variant="outlined"
                    sx={{
                      position: 'relative',
                      height: '100%',
                      borderRadius: selected ? '28px' : '12px',
                      borderColor: selected ? scheme.primary : scheme.outlineVariant,
                      borderWidth: selected ? 2 : 1,
                      backgroundColor: selected
                        ? scheme.primaryContainer
                        : scheme.surfaceContainerLow,
                    }}
                  >
                    <CardActionArea
                      sx={{ height: '100%' }}
                      onClick={() => {
                        setSelection({ mode, user: u.name, eventId: selection.eventId });
                        setSetupStep(currentEvent ? null : 'event');
                      }}
                    >
                      <CardContent sx={{ p: 3, textAlign: 'center' }}>
                        <Box
                          sx={{
                            width: 56,
                            height: 56,
                            mx: 'auto',
                            borderRadius: '999px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: selected
                              ? scheme.primary
                              : scheme.secondaryContainer,
                            color: selected
                              ? scheme.onPrimary
                              : scheme.onSecondaryContainer,
                            fontSize: 22,
                            fontWeight: 700,
                            transition: `background-color 200ms ${EASING_STANDARD}`,
                          }}
                        >
                          {u.name.slice(0, 1)}
                        </Box>
                        <Typography
                          sx={{
                            mt: 1.5,
                            fontSize: 16,
                            lineHeight: '24px',
                            fontWeight: 700,
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {u.name}
                        </Typography>
                      </CardContent>
                    </CardActionArea>
                    <Tooltip title="名前を変更">
                      <IconButton
                        size="small"
                        aria-label={`${u.name} の名前を変更`}
                        onClick={() => setUserNameDialog({ target: u, selectAfter: false })}
                        sx={{ position: 'absolute', top: 4, right: 4 }}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Card>
                </Grid>
              );
            })}
            <Grid size={{ xs: 6, sm: 4 }}>
              <Card
                variant="outlined"
                sx={{
                  height: '100%',
                  borderStyle: 'dashed',
                  borderColor: scheme.outline,
                  backgroundColor: 'transparent',
                }}
              >
                <CardActionArea
                  sx={{ height: '100%' }}
                  onClick={() => setUserNameDialog({ target: null, selectAfter: true })}
                >
                  <CardContent sx={{ p: 3, textAlign: 'center' }}>
                    <Box
                      sx={{
                        width: 56,
                        height: 56,
                        mx: 'auto',
                        borderRadius: '999px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: `1px solid ${scheme.outline}`,
                        color: scheme.primary,
                      }}
                    >
                      <PersonAddIcon />
                    </Box>
                    <Typography
                      sx={{ mt: 1.5, fontSize: 16, lineHeight: '24px', fontWeight: 500, color: scheme.primary }}
                    >
                      ユーザー追加
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Grid>
          </Grid>
          {!usersState.loaded && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              ユーザー一覧を読み込み中…（オフライン時は前回の内容を表示します）
            </Typography>
          )}
          <Button
            startIcon={<ArrowBackIcon />}
            onClick={() => setSetupStep('mode')}
            sx={{ mt: 3 }}
          >
            モード選択に戻る
          </Button>
        </>
      )}
      {effectiveStep === 'event' && mode && user && (
        <>
          <Typography variant="h6">イベントを選択</Typography>
          <Typography variant="body2" color="text.secondary" gutterBottom sx={{ overflowWrap: 'anywhere' }}>
            {MODES[mode].label} / {user}
          </Typography>
          {!eventsState.loaded && eventsState.events.length === 0 ? (
            <Stack alignItems="center" sx={{ py: 4 }}>
              <CircularProgress />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                読み込み中…（オフライン時はキャッシュを表示します）
              </Typography>
            </Stack>
          ) : (
            <>
              <Stack spacing={1.5} sx={{ mt: 2 }}>
                {eventsState.events.filter((e) => !e.archived).map((ev) => {
                  const selected = ev.id === eventId;
                  return (
                    <Card
                      key={ev.id}
                      variant="outlined"
                      sx={{
                        borderRadius: selected ? '28px' : '12px',
                        borderColor: selected ? scheme.primary : scheme.outlineVariant,
                        borderWidth: selected ? 2 : 1,
                        backgroundColor: selected
                          ? scheme.primaryContainer
                          : scheme.surfaceContainerLow,
                      }}
                    >
                      <CardActionArea
                        onClick={() => {
                          setSelection({ mode, user, eventId: ev.id });
                          setSetupStep(null);
                          setCart({});
                        }}
                      >
                        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                          <Stack direction="row" alignItems="center" spacing={2}>
                            <Box
                              sx={{
                                width: 48,
                                height: 48,
                                flexShrink: 0,
                                borderRadius: '999px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: selected
                                  ? scheme.primary
                                  : scheme.secondaryContainer,
                                color: selected
                                  ? scheme.onPrimary
                                  : scheme.onSecondaryContainer,
                              }}
                            >
                              <EventIcon />
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography
                                sx={{
                                  fontSize: 16,
                                  lineHeight: '24px',
                                  fontWeight: 700,
                                  overflowWrap: 'anywhere',
                                }}
                              >
                                {ev.name}
                              </Typography>
                              <Typography variant="body2" color="text.secondary">
                                {ev.date} / 作成: {ev.createdBy}
                              </Typography>
                            </Box>
                            {selected ? (
                              <CheckCircleIcon sx={{ color: scheme.primary }} />
                            ) : (
                              <ChevronRightIcon sx={{ color: scheme.onSurfaceVariant }} />
                            )}
                          </Stack>
                        </CardContent>
                      </CardActionArea>
                    </Card>
                  );
                })}
                {eventsState.events.length === 0 && (
                  <Alert severity="info">イベントがまだありません。作成してください。</Alert>
                )}
              </Stack>
              <Button
                variant="contained"
                size="large"
                fullWidth
                startIcon={<AddIcon />}
                onClick={() => setEventDialogOpen(true)}
                sx={{
                  mt: 3,
                  borderRadius: '16px',
                  backgroundColor: scheme.primaryContainer,
                  color: scheme.onPrimaryContainer,
                  '&:hover': { backgroundColor: scheme.primaryContainer },
                }}
              >
                新しいイベントを作成
              </Button>
              <Button
                startIcon={<ArrowBackIcon />}
                onClick={() => setSetupStep('user')}
                sx={{ mt: 1 }}
              >
                ユーザー選択に戻る
              </Button>
            </>
          )}
        </>
      )}
    </Container>
  );

  // ---------- メイン画面 ----------
  const visibleItems = eventData.items.filter((i) => showArchived || !i.archived);
  const pending = pendingCount();
  const online = isConnected();

  const cartPanel = (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" gutterBottom>
        <ShoppingCartIcon sx={{ verticalAlign: 'middle', mr: 1 }} />
        カート（{cartCount}点）
      </Typography>
      {cartLines.length === 0 ? (
        <Typography variant="body2" color="text.secondary">頒布物をタップして追加</Typography>
      ) : (
        <Stack spacing={1}>
          {cartLines.map((l) => (
            <Stack key={l.itemId} direction="row" alignItems="center" spacing={1}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap>{l.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {yen(l.price)} / 受取: {l.recipient}
                </Typography>
              </Box>
              <IconButton size="small" onClick={() => setCartQty(l.itemId, l.qty - 1)}>
                <RemoveIcon fontSize="small" />
              </IconButton>
              <Typography sx={{ minWidth: 24, textAlign: 'center' }}>{l.qty}</Typography>
              <IconButton
                size="small"
                onClick={() => {
                  const item = eventData.items.find((i) => i.id === l.itemId);
                  if (item) addToCart(item);
                }}
              >
                <AddIcon fontSize="small" />
              </IconButton>
              <Typography variant="body2" sx={{ minWidth: 72, textAlign: 'right' }}>
                {yen(l.price * l.qty)}
              </Typography>
            </Stack>
          ))}
          <Divider />
          <Stack direction="row" justifyContent="space-between">
            <Typography variant="h6">合計</Typography>
            <Typography variant="h6">{yen(cartTotal)}</Typography>
          </Stack>
          <Button variant="contained" size="large" onClick={() => setCheckoutOpen(true)}>
            会計へ
          </Button>
          <Button color="inherit" onClick={() => setCart({})}>カートを空にする</Button>
        </Stack>
      )}
    </Paper>
  );

  // M3 ナビゲーション: スマホはナビゲーションバー（高さ80、アクティブ
  // インジケーター64x32ピル、アイコン24、ラベル label-medium、セーフエリア）、
  // タブレットはナビゲーションレール（幅80、インジケーター56x32）。
  const navItems: { id: TabId; label: string; Icon: typeof PointOfSaleIcon }[] = [
    { id: 'register', label: 'レジ', Icon: PointOfSaleIcon },
    { id: 'items', label: '頒布物', Icon: Inventory2Icon },
    { id: 'cash', label: 'レジ金', Icon: AccountBalanceWalletIcon },
    { id: 'history', label: '履歴', Icon: HistoryIcon },
    { id: 'summary', label: '集計・精算', Icon: BarChartIcon },
  ];
  const renderNavDestination = (item: (typeof navItems)[number], rail: boolean) => {
    const active = tab === item.id;
    const { Icon } = item;
    return (
      <ButtonBase
        key={item.id}
        onClick={() => setTab(item.id)}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        sx={{
          flex: rail ? 'none' : 1,
          width: rail ? 80 : 'auto',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '4px',
          pt: rail ? 0 : '12px',
          pb: rail ? 0 : '16px',
          color: active ? scheme.onSurface : scheme.onSurfaceVariant,
          '&:hover .nav-indicator': {
            backgroundColor: active
              ? scheme.secondaryContainer
              : `color-mix(in srgb, ${scheme.onSurface} 8%, transparent)`,
          },
        }}
      >
        <Box
          className="nav-indicator"
          sx={{
            width: rail ? 56 : 64,
            height: 32,
            borderRadius: '999px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: active ? scheme.secondaryContainer : 'transparent',
            color: active ? scheme.onSecondaryContainer : scheme.onSurfaceVariant,
            transform: active ? 'scaleX(1)' : 'scaleX(0.6)',
            transition: `transform 300ms ${EASING_SPRING}, background-color 200ms ${EASING_STANDARD}`,
          }}
        >
          <Icon sx={{ fontSize: 24 }} />
        </Box>
        <Typography
          sx={{
            fontSize: 12,
            lineHeight: '16px',
            fontWeight: active ? 700 : 500,
            letterSpacing: '0.5px',
          }}
        >
          {item.label}
        </Typography>
      </ButtonBase>
    );
  };
  const renderNavigation = () =>
    isTablet ? (
      <Box
        component="nav"
        aria-label="メインナビゲーション"
        sx={{
          position: 'fixed',
          left: 0,
          top: 0,
          bottom: 0,
          width: 80,
          zIndex: 1100,
          backgroundColor: scheme.surface,
          borderRight: `1px solid ${scheme.outlineVariant}`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          pt: 'max(16px, env(safe-area-inset-top))',
          pb: 'max(16px, env(safe-area-inset-bottom))',
          gap: '12px',
          overflowY: 'auto',
        }}
      >
        {navItems.map((item) => renderNavDestination(item, true))}
      </Box>
    ) : (
      <Box
        component="nav"
        aria-label="メインナビゲーション"
        sx={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 1100,
          height: 'calc(80px + env(safe-area-inset-bottom))',
          paddingBottom: 'env(safe-area-inset-bottom)',
          backgroundColor: scheme.surfaceContainer,
          display: 'flex',
          alignItems: 'stretch',
        }}
      >
        {navItems.map((item) => renderNavDestination(item, false))}
      </Box>
    );

  const renderMain = () => (
    <Box
      sx={{
        ml: isTablet ? '80px' : 0,
        pb: isTablet ? 0 : 'calc(80px + env(safe-area-inset-bottom))',
      }}
    >
      <AppBar position="sticky">
        <Toolbar sx={{ gap: 0.5, flexWrap: 'wrap', py: 0.5 }}>
          <Typography sx={{ mr: 1, fontSize: 22, lineHeight: '28px', fontWeight: 700 }}>コミケレジ</Typography>
          <Chip
            label={mode ? MODES[mode].label : ''}
            onClick={() => setSetupStep('mode')}
            color="primary"
            size="small"
            sx={{
              height: 'auto',
              maxWidth: { xs: '72vw', sm: 'none' },
              '& .MuiChip-label': {
                whiteSpace: 'normal',
                overflowWrap: 'anywhere',
                py: 0.5,
                lineHeight: 1.3,
              },
            }}
          />
          <Chip label={user ?? ''} onClick={() => setSetupStep('user')} size="small" />
          <Chip
            label={currentEvent ? `${currentEvent.name} ${currentEvent.date}` : ''}
            onClick={() => setSetupStep('event')}
            size="small"
          />
          <Tooltip title="ユーザー管理（追加・名前変更）">
            <IconButton color="inherit" onClick={() => setUserManageOpen(true)}>
              <ManageAccountsIcon />
            </IconButton>
          </Tooltip>
          <Box sx={{ flex: 1 }} />
          <Tooltip title={online ? (pending > 0 ? `未送信 ${pending}件` : '同期済み') : 'オフライン（端末に保存中）'}>
            <Chip
              size="small"
              icon={online && pending === 0 ? <CloudDoneIcon /> : <CloudOffIcon />}
              label={isDemo ? 'デモ' : pending > 0 ? `未送信${pending}` : online ? '同期済み' : 'オフライン'}
              color={online && pending === 0 ? 'primary' : 'error'}
            />
          </Tooltip>
          <Tooltip title={wakeLock ? '画面消灯防止 ON' : '画面消灯防止 OFF'}>
            <IconButton color="inherit" onClick={() => setWakeLock(!wakeLock)}>
              <ScreenLockPortraitIcon color={wakeLock ? 'primary' : 'inherit'} />
            </IconButton>
          </Tooltip>
          <Tooltip title="ダークモード切替">
            <IconButton color="inherit" onClick={toggleDark}>
              {dark ? <LightModeIcon /> : <DarkModeIcon />}
            </IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>

      <Container maxWidth="lg" sx={{ py: 2, pb: tab === 'register' && cartCount > 0 && !isTablet ? 12 : 4 }}>
        {isDemo && (
          <Alert
            severity="warning"
            sx={{ mb: 2 }}
            action={<Button size="small" onClick={() => { resetDemo(); setCart({}); setSnackbar('デモデータを初期化しました'); }}>初期化</Button>}
          >
            デモモードです。本番DBには接続せず、この端末内だけで動作します。
          </Alert>
        )}
        {!eventData.loaded && (
          <Alert severity="info" sx={{ mb: 2 }}>データを読み込み中…（キャッシュがあれば表示しています）</Alert>
        )}

        {tab === 'register' && (
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, md: 8 }}>
              {visibleItems.filter((i) => !i.archived).length === 0 ? (
                <Alert severity="info">
                  頒布物が登録されていません。「頒布物」タブから登録してください。
                </Alert>
              ) : (
                <Grid container spacing={1.5}>
                  {visibleItems.filter((i) => !i.archived).map((item) => {
                    const remaining = remainingStock(item, agg);
                    const soldOut = remaining !== null && remaining <= 0;
                    const inCart = cart[item.id] ?? 0;
                    return (
                      <Grid key={item.id} size={{ xs: 6, sm: 4, lg: 3 }}>
                        <Card
                          variant="outlined"
                          sx={{
                            opacity: soldOut ? 0.5 : 1,
                            height: '100%',
                            borderRadius: inCart > 0 ? '28px' : '12px',
                            borderColor: inCart > 0 ? scheme.primary : scheme.outlineVariant,
                            borderWidth: inCart > 0 ? 2 : 1,
                            backgroundColor: inCart > 0
                              ? scheme.primaryContainer
                              : scheme.surfaceContainerLow,
                          }}
                        >
                          <CardActionArea onClick={() => addToCart(item)} disabled={soldOut} sx={{ height: '100%' }}>
                            <CardContent>
                              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                                {item.name}
                              </Typography>
                              <Typography sx={{ fontSize: 22, lineHeight: '28px', fontWeight: 700, color: scheme.primary }}>{yen(item.price)}</Typography>
                              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                                <Chip size="small" label={`受取: ${item.recipient}`} />
                                <Chip
                                  size="small"
                                  color={soldOut ? 'error' : remaining !== null && remaining <= 3 ? 'warning' : 'default'}
                                  label={remaining === null ? '在庫無制限' : soldOut ? '完売' : `残り${remaining}`}
                                />
                                {inCart > 0 && <Chip size="small" color="secondary" label={`カート ${inCart}`} />}
                              </Stack>
                            </CardContent>
                          </CardActionArea>
                        </Card>
                      </Grid>
                    );
                  })}
                </Grid>
              )}
            </Grid>
            <Grid size={{ xs: 12, md: 4 }}>
              <Box sx={{ position: isTablet ? 'sticky' : 'static', top: isTablet ? 128 : undefined }}>
                {cartPanel}
              </Box>
            </Grid>
          </Grid>
        )}

        {tab === 'items' && (
          <Stack spacing={2}>
            {isYakiri && (
              <Alert severity="info">
                頒布物一覧は統括部と関西支部で共通です（どちらで登録・編集・アーカイブしても
                他方に即反映）。在庫数の定義も共通で、残数はこのイベントの売上から
                別々に計算されます。
              </Alert>
            )}
            <Stack direction="row" spacing={1} alignItems="center">
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setItemDialog('new')}>
                頒布物を登録
              </Button>
              <FormControlLabel
                control={<Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />}
                label="アーカイブ済みも表示"
              />
            </Stack>
            <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <List>
              {visibleItems.map((item) => {
                const remaining = remainingStock(item, agg);
                const sold = agg.items[item.id];
                return (
                  <ListItem
                    key={item.id}
                    divider
                    secondaryAction={
                      <Stack direction="row">
                        <IconButton onClick={() => setItemDialog(item)}><EditIcon /></IconButton>
                        <IconButton
                          onClick={() => {
                            if (!eventId || !user) return;
                            writeItem(eventId, {
                              ...item, archived: !item.archived,
                              updatedAt: Date.now(), updatedBy: user,
                            }, mode ?? undefined);
                            setSnackbar(item.archived ? 'アーカイブを解除しました' : 'アーカイブしました');
                          }}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Stack>
                    }
                  >
                    <ListItemText
                      primary={`${item.name}${item.archived ? '（アーカイブ済み）' : ''}`}
                      secondary={`${yen(item.price)} / 受取: ${item.recipient} / ${
                        remaining === null ? '在庫無制限' : `残り${remaining}（初期${item.stock}）`
                      } / 販売 ${sold?.soldQty ?? 0}点 ${yen(sold?.soldAmount ?? 0)}`}
                    />
                  </ListItem>
                );
              })}
            </List>
            </Paper>
          </Stack>
        )}

        {tab === 'cash' && (
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>レジ金 — 合計 {yen(agg.drawerTotal)}</Typography>
              <Grid container spacing={1}>
                {DENOMINATIONS.map((d) => (
                  <Grid key={d} size={{ xs: 4, sm: 2 }}>
                    <Paper variant="outlined" sx={{ p: 1, textAlign: 'center', borderRadius: '8px' }}>
                      <Typography variant="caption" color="text.secondary">{d.toLocaleString()}円</Typography>
                      <Typography variant="h6" color={(agg.drawer[String(d)] || 0) < 0 ? 'error' : undefined}>
                        {agg.drawer[String(d)] || 0}枚
                      </Typography>
                    </Paper>
                  </Grid>
                ))}
              </Grid>
              {DENOMINATIONS.some((d) => (agg.drawer[String(d)] || 0) < 0) && (
                <Alert severity="error" sx={{ mt: 1 }}>
                  マイナスの金種があります。記録漏れ（準備金・調整）を確認してください。
                </Alert>
              )}
            </Paper>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="contained" onClick={() => setReserveOpen(true)}>準備金・予備金を追加</Button>
              <Button variant="outlined" onClick={() => setWithdrawOpen(true)}>途中出金</Button>
              <Button variant="outlined" onClick={() => setAdjustOpen(true)}>調整（経費・過不足）</Button>
              <Button variant="outlined" color="secondary" onClick={() => setTransferOpen(true)}>
                他モードへ受け渡し
              </Button>
            </Stack>
            <Grid container spacing={1.5}>
              {users.map((u) => {
                const s = agg.users[u];
                return (
                  <Grid key={u} size={{ xs: 6, md: 3 }}>
                    <Card variant="outlined">
                      <CardContent>
                        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{u}</Typography>
                        <Typography variant="body2">配分額 <b>{yen(s?.allocation ?? 0)}</b></Typography>
                        <Typography variant="body2" color="text.secondary">
                          準備金 {yen(s?.reserve ?? 0)} / 売上 {yen(s?.sales ?? 0)}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          出金済み {yen(s?.withdrawn ?? 0)} / 調整 {yen(s?.adjust ?? 0)}
                        </Typography>
                        {((s?.transferredIn ?? 0) !== 0 || (s?.transferredOut ?? 0) !== 0) && (
                          <Typography variant="body2" color="text.secondary">
                            モード間受入 {yen(s?.transferredIn ?? 0)} / 送出 {yen(s?.transferredOut ?? 0)}
                          </Typography>
                        )}
                        <Typography variant="body2">出金可能 {yen(s?.withdrawable ?? 0)}</Typography>
                        {otherModeAggregates.map(
                          ({ mode: m, latest }) =>
                            latest &&
                            (latest.agg.users[u]?.allocation ?? 0) !== 0 && (
                              <Typography key={m} variant="body2" color="secondary">
                                {MODES[m].label}「{latest.event.name}」に残っている配分{' '}
                                {yen(latest.agg.users[u].allocation)}
                              </Typography>
                            ),
                        )}
                      </CardContent>
                    </Card>
                  </Grid>
                );
              })}
            </Grid>
          </Stack>
        )}

        {tab === 'history' && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h6" sx={{ flex: 1 }}>履歴（{eventData.entries.length}件）</Typography>
              <Button startIcon={<DownloadIcon />} onClick={downloadCsv} disabled={eventData.entries.length === 0}>
                CSV
              </Button>
            </Stack>
            <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <List>
              {[...eventData.entries].reverse().map((e) => {
                const cancelled = agg.cancelledIds.has(e.id);
                return (
                  <ListItem
                    key={e.id}
                    divider
                    secondaryAction={
                      e.type !== 'cancel' && !cancelled ? (
                        <Button size="small" color="error" onClick={() => setCancelTarget(e)}>
                          取消
                        </Button>
                      ) : undefined
                    }
                  >
                    <ListItemText
                      primary={
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Chip size="small" label={ENTRY_LABEL[e.type]} />
                          <Typography
                            variant="body1"
                            sx={{ textDecoration: cancelled ? 'line-through' : undefined }}
                          >
                            {e.type === 'cancel' ? '' : yen(entryAmount(e))}
                          </Typography>
                          {cancelled && <Chip size="small" color="error" label="取消済み" />}
                        </Stack>
                      }
                      secondary={`${new Date(e.createdAt).toLocaleString('ja-JP')} / 操作: ${e.actor}${
                        e.target ? ` / 対象: ${e.target}` : ''
                      }${entryDetail(e) ? ` / ${entryDetail(e)}` : ''}`}
                    />
                  </ListItem>
                );
              })}
            </List>
            </Paper>
            {eventData.entries.length === 0 && (
              <Alert severity="info">まだ記録がありません。</Alert>
            )}
          </Stack>
        )}

        {tab === 'summary' && (
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                売上集計 — 合計 {yen(agg.totalSales)}（{agg.saleCount}会計）
              </Typography>
              <Typography variant="subtitle2" gutterBottom>ユーザー別</Typography>
              <List dense>
                {users.map((u) => {
                  const s = agg.users[u];
                  return (
                    <ListItem key={u} divider>
                      <ListItemText
                        primary={`${u}: 配分額 ${yen(s?.allocation ?? 0)}`}
                        secondary={`準備金 ${yen(s?.reserve ?? 0)} + 売上 ${yen(s?.sales ?? 0)} - 出金 ${yen(s?.withdrawn ?? 0)} + 調整 ${yen(s?.adjust ?? 0)}${
                          (s?.transferredIn ?? 0) !== 0 || (s?.transferredOut ?? 0) !== 0
                            ? ` + モード間受入 ${yen(s?.transferredIn ?? 0)} - 送出 ${yen(s?.transferredOut ?? 0)}`
                            : ''
                        }`}
                      />
                    </ListItem>
                  );
                })}
              </List>
              <Typography variant="subtitle2" gutterBottom sx={{ mt: 2 }}>頒布物別</Typography>
              <List dense>
                {Object.values(agg.items).map((s) => (
                  <ListItem key={s.itemId} divider>
                    <ListItemText primary={s.name} secondary={`${s.soldQty}点 / ${yen(s.soldAmount)}`} />
                  </ListItem>
                ))}
                {Object.keys(agg.items).length === 0 && (
                  <ListItem><ListItemText primary="まだ販売がありません" /></ListItem>
                )}
              </List>
            </Paper>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>精算 — レジ金 {yen(agg.drawerTotal)} の配分</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                <Chip label={`レジ残金 ${yen(progress.drawerTotal)}`} />
                <Chip
                  label={`未払い配分 ${yen(progress.unpaidTotal)}`}
                  color={progress.unpaidTotal > 0 ? 'warning' : 'default'}
                />
                {progress.overpaidTotal > 0 && (
                  <Chip label={`渡し過ぎ ${yen(progress.overpaidTotal)}`} color="error" />
                )}
              </Stack>
              {progress.complete ? (
                <Alert severity="success" sx={{ mb: 2 }}>
                  精算完了 — レジ残金は0円で、全ユーザーの配分が支払い済みです。
                </Alert>
              ) : settlement.exact ? (
                <Alert severity="success" sx={{ mb: 2 }}>
                  配分額どおりに金種を分けられます。各ユーザーの「支払いを記録」で
                  実際に渡した分を記録すると、レジ残金が減っていきます。
                </Alert>
              ) : (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  金種の都合でちょうど分けられないため、差額最小の配分を表示しています。
                  実際に渡した額で支払いを記録すると、差額は配分残高
                  （未払い／渡し過ぎ）として残ります。後渡しで調整してください。
                </Alert>
              )}
              <Grid container spacing={1.5}>
                {users.map((u) => {
                  const allocation = agg.users[u]?.allocation ?? 0;
                  const proposed = settlement.allocation[u] ?? emptyCounts();
                  return (
                    <Grid key={u} size={{ xs: 12, sm: 6 }}>
                      <Card variant="outlined">
                        <CardContent>
                          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                            {u} — {yen(settlement.allocatedAmount[u] ?? 0)}
                            {(settlement.deviation[u] ?? 0) !== 0 && (
                              <Typography component="span" variant="body2" color="warning.main">
                                （配分残高 {yen(allocation)} との差 {yen(settlement.deviation[u])}）
                              </Typography>
                            )}
                          </Typography>
                          <Typography variant="body2" color="text.secondary" gutterBottom>
                            配分残高 {yen(allocation)}
                            {allocation < 0 && '（渡し過ぎ）'}
                            {allocation === 0 && '（支払い済み）'}
                          </Typography>
                          <DenomChips counts={proposed} />
                          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
                            <Button
                              variant="contained"
                              size="small"
                              disabled={allocation <= 0}
                              onClick={() =>
                                setSettlementPay({ user: u, counts: proposed, method: 'withdraw' })
                              }
                            >
                              支払いを記録
                            </Button>
                            <Button
                              variant="outlined"
                              size="small"
                              disabled={allocation <= 0}
                              onClick={() =>
                                setSettlementPay({ user: u, counts: proposed, method: 'transfer' })
                              }
                            >
                              他モードへ受け渡し
                            </Button>
                          </Stack>
                        </CardContent>
                      </Card>
                    </Grid>
                  );
                })}
              </Grid>
              {otherModeAggregates.map(({ mode: m, aggregates }) => (
                <Box key={m}>
                  <Typography variant="subtitle2" sx={{ mt: 2 }} gutterBottom>
                    {MODES[m].label}に残っている配分
                  </Typography>
                  {aggregates.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      そのモードのイベントがまだありません。
                    </Typography>
                  ) : (
                    aggregates.map(({ event: ev, agg: sAgg }) => {
                      const rows = Object.values(sAgg.users).filter(
                        (x) => x.allocation !== 0,
                      );
                      return (
                        <Box key={ev.id} sx={{ mb: 1 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {ev.name}（{ev.date}）
                          </Typography>
                          {rows.length === 0 ? (
                            <Typography variant="body2" color="text.secondary">
                              残っている配分はありません。
                            </Typography>
                          ) : (
                            rows.map((x) => (
                              <Typography key={x.user} variant="body2">
                                {x.user}: {yen(x.allocation)}
                              </Typography>
                            ))
                          )}
                        </Box>
                      );
                    })
                  )}
                </Box>
              ))}
              <Typography variant="caption" color="text.secondary">
                あとで受け取る分は、受け渡し元のイベントで「他モードへ受け渡し」を
                記録するとこちらの配分に移ります。
              </Typography>
              {settlement.transfers.length > 0 && (
                <>
                  <Typography variant="subtitle2" sx={{ mt: 2 }} gutterBottom>後渡し</Typography>
                  {settlement.transfers.map((t, i) => (
                    <Typography key={i} variant="body1">
                      {t.from} → {t.to} に <b>{yen(t.amount)}</b>
                    </Typography>
                  ))}
                </>
              )}
            </Paper>
          </Stack>
        )}
      </Container>

      {tab === 'register' && cartCount > 0 && !isTablet && (
        <Button
          variant="contained"
          startIcon={<ShoppingCartIcon />}
          onClick={() => setCheckoutOpen(true)}
          sx={{
            // M3 拡張FAB: 高さ56、shape large(16)、primary-container、
            // ナビゲーションバー(80)+マージン16の上に配置
            position: 'fixed',
            right: 16,
            bottom: 'calc(96px + env(safe-area-inset-bottom))',
            zIndex: 1100,
            height: 56,
            borderRadius: '16px',
            padding: '16px 20px',
            backgroundColor: scheme.primaryContainer,
            color: scheme.onPrimaryContainer,
            fontSize: 16,
            boxShadow:
              '0 1px 2px rgba(0,0,0,0.3), 0 2px 6px 2px rgba(0,0,0,0.15)',
            '&:hover': { backgroundColor: scheme.primaryContainer },
            '&:active': { borderRadius: '28px' },
          }}
        >
          会計へ {cartCount}点 / {yen(cartTotal)}
        </Button>
      )}
      {renderNavigation()}
    </Box>
  );

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {effectiveStep ? renderSetup() : renderMain()}

      {checkoutOpen && user && eventId && (
        <CheckoutDialog
          lines={cartLines}
          total={cartTotal}
          drawer={agg.drawer}
          actor={user}
          onClose={() => setCheckoutOpen(false)}
          onConfirm={(sale, adjust) => {
            writeEntry(eventId, sale);
            if (adjust) writeEntry(eventId, adjust);
            setCart({});
            setCheckoutOpen(false);
            setSnackbar(`会計を記録しました（${yen(sale.total ?? 0)}）`);
          }}
        />
      )}
      {reserveOpen && user && eventId && (
        <ReserveDialog
          users={dialogUsers}
          actor={user}
          onClose={() => setReserveOpen(false)}
          onConfirm={(e) => {
            writeEntry(eventId, e);
            setReserveOpen(false);
            setSnackbar('準備金を記録しました');
          }}
        />
      )}
      {withdrawOpen && user && eventId && (
        <WithdrawDialog
          users={dialogUsers}
          actor={user}
          drawer={agg.drawer}
          agg={agg}
          onClose={() => setWithdrawOpen(false)}
          onConfirm={(e) => {
            writeEntry(eventId, e);
            setWithdrawOpen(false);
            setSnackbar('出金を記録しました');
          }}
        />
      )}
      {adjustOpen && user && eventId && (
        <AdjustDialog
          users={dialogUsers}
          actor={user}
          drawer={agg.drawer}
          onClose={() => setAdjustOpen(false)}
          onConfirm={(e) => {
            writeEntry(eventId, e);
            setAdjustOpen(false);
            setSnackbar('調整を記録しました');
          }}
        />
      )}
      {itemDialog && user && eventId && (
        <ItemDialog
          users={recipientUsers}
          actor={user}
          initial={itemDialog === 'new' ? null : itemDialog}
          onClose={() => setItemDialog(null)}
          onSave={(item) => {
            writeItem(eventId, item, mode ?? undefined);
            setItemDialog(null);
            setSnackbar('頒布物を保存しました');
          }}
        />
      )}
      {eventDialogOpen && (
        <EventDialog
          events={eventsState.events.filter((e) => !e.archived)}
          sharedCatalog={isYakiri}
          onClose={() => setEventDialogOpen(false)}
          onCreate={createEvent}
        />
      )}
      {cancelTarget && user && eventId && (
        <Dialog open onClose={() => setCancelTarget(null)}>
          <DialogTitle>この記録を取り消しますか？</DialogTitle>
          <DialogContent>
            <Typography>
              {ENTRY_LABEL[cancelTarget.type]} {yen(entryAmount(cancelTarget))}
              {entryDetail(cancelTarget) ? `（${entryDetail(cancelTarget)}）` : ''}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              取消は逆仕訳として記録され、元の記録は履歴に残ります。在庫・レジ金・売上は自動で戻ります。
              {(cancelTarget.type === 'transfer-out' || cancelTarget.type === 'transfer-in') &&
                ' モード間受け渡しのため、相手モードのペア記録も同時に取り消されます。'}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCancelTarget(null)}>やめる</Button>
            <Button
              color="error"
              variant="contained"
              onClick={() => {
                const paired = cancelEntry(eventId, cancelTarget, user);
                setCancelTarget(null);
                setSnackbar(paired ? 'ペア両方を取り消しました' : '取り消しました');
              }}
            >
              取り消す
            </Button>
          </DialogActions>
        </Dialog>
      )}
      {userNameDialog && mode && (
        <UserNameDialog
          title={userNameDialog.target ? '名前を変更' : 'ユーザーを追加'}
          initialName={userNameDialog.target?.name ?? ''}
          existingNames={allSavedNames}
          excludeName={userNameDialog.target?.name}
          onClose={() => setUserNameDialog(null)}
          onSave={(name) =>
            userNameDialog.target
              ? renameUser(userNameDialog.target, name)
              : addUser(name, userNameDialog.selectAfter)
          }
        />
      )}
      {userManageOpen && mode && (
        <UserManageDialog
          users={usersState.users}
          existingNames={allSavedNames}
          onClose={() => setUserManageOpen(false)}
          onAdd={(name) => addUser(name, false)}
          onRename={(u, name) => renameUser(u, name)}
        />
      )}
      {transferOpen && user && eventId && mode && currentEvent && (
        <TransferDialog
          users={transferUsers}
          actor={user}
          drawer={agg.drawer}
          agg={agg}
          fromMode={mode}
          counterparts={transferCounterparts}
          onClose={() => setTransferOpen(false)}
          onConfirm={(target, counts, toMode, toEvent, note) => {
            writeTransferPair({
              fromMode: mode,
              fromEventId: eventId,
              fromEventName: currentEvent.name,
              toMode,
              toEventId: toEvent.id,
              toEventName: toEvent.name,
              target,
              actor: user,
              counts,
              note: note || undefined,
            });
            setTransferOpen(false);
            setSnackbar(
              `${target} の配分 ${yen(countsTotal(counts))} を${MODES[toMode].label}「${toEvent.name}」へ受け渡しました`,
            );
          }}
        />
      )}
      {settlementPay?.method === 'withdraw' && user && eventId && (
        <WithdrawDialog
          users={dialogUsers}
          actor={user}
          drawer={agg.drawer}
          agg={agg}
          settlement={{ target: settlementPay.user, counts: settlementPay.counts }}
          onClose={() => setSettlementPay(null)}
          onConfirm={(e) => {
            writeEntry(eventId, e);
            setSettlementPay(null);
            setSnackbar(
              `${settlementPay.user} への精算支払い ${yen(countsTotal(e.counts))} を記録しました`,
            );
          }}
        />
      )}
      {settlementPay?.method === 'transfer' && user && eventId && mode && currentEvent && (
        <TransferDialog
          users={transferUsers}
          actor={user}
          drawer={agg.drawer}
          agg={agg}
          fromMode={mode}
          counterparts={transferCounterparts}
          settlement={{ target: settlementPay.user, counts: settlementPay.counts }}
          onClose={() => setSettlementPay(null)}
          onConfirm={(target, counts, toMode, toEvent, note) => {
            writeTransferPair({
              fromMode: mode,
              fromEventId: eventId,
              fromEventName: currentEvent.name,
              toMode,
              toEventId: toEvent.id,
              toEventName: toEvent.name,
              target,
              actor: user,
              counts,
              note: note || undefined,
            });
            setSettlementPay(null);
            setSnackbar(
              `${target} の配分 ${yen(countsTotal(counts))} を${MODES[toMode].label}「${toEvent.name}」へ受け渡しました`,
            );
          }}
        />
      )}
      <Snackbar
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        open={snackbar !== ''}
        autoHideDuration={3000}
        onClose={() => setSnackbar('')}
        message={snackbar}
      />
    </ThemeProvider>
  );
}
