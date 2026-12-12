// 自前UIコンポーネント（E233系TIMSモニタ再現）。MUI/Emotionは使わない。
// 見た目は tims.css の単色ベベルボタン・スレート地・黒帯で構成する。
import React, { useEffect, useRef, useState } from 'react';

/**
 * exeの_Blinkは押下ボタン自体の点滅ではない。選択肢を押すと設定ボタン
 * （次へ/設定）がBlink状態になり、400msタイマーで白⇔青に点滅し続ける。
 * ここでは互換のため何もしない（点滅は .tbtn-set-blink クラスで付ける）。
 */
export function blinkButton(_el: HTMLElement | null) { /* exe挙動に合わせ無効 */ }

/**
 * 遷移系ボタンの押下挙動: 凹んだ状態を短く見せ、凸に戻ってから遷移する。
 * 凹み160ms → 戻して80ms後に実行（合計240ms）。遷移待ち中の再押下は無視。
 * prefers-reduced-motion時は即実行。
 */
export function usePressTransition() {
  const [pressed, setPressed] = useState(false);
  const timers = useRef<number[]>([]);
  const busy = useRef(false);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  const run = (fn: () => void) => {
    if (busy.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { fn(); return; }
    busy.current = true;
    setPressed(true);
    timers.current.push(window.setTimeout(() => setPressed(false), 160));
    timers.current.push(window.setTimeout(() => { busy.current = false; fn(); }, 240));
  };
  return { pressed, run };
}

type Sx = Record<string, unknown>;

const SPACE_KEYS: Record<string, string[]> = {
  p: ['padding'], px: ['paddingLeft', 'paddingRight'], py: ['paddingTop', 'paddingBottom'],
  pt: ['paddingTop'], pb: ['paddingBottom'], pl: ['paddingLeft'], pr: ['paddingRight'],
  m: ['margin'], mx: ['marginLeft', 'marginRight'], my: ['marginTop', 'marginBottom'],
  mt: ['marginTop'], mb: ['marginBottom'], ml: ['marginLeft'], mr: ['marginRight'],
  gap: ['gap'], rowGap: ['rowGap'], columnGap: ['columnGap'],
};
const COLOR_ALIASES: Record<string, string> = {
  'text.primary': '#ffffff', 'text.secondary': '#d6d6d9',
  'error.main': '#ff403c', error: '#ff403c',
  'warning.main': '#fffb3c', warning: '#fffb3c',
  'success.main': '#a9fcc3', success: '#a9fcc3',
  'info.main': '#41fbff', info: '#41fbff',
  'primary.main': '#41fbff', primary: '#41fbff',
  'secondary.main': '#41fbff', secondary: '#41fbff',
  divider: '#98a4b8', inherit: 'inherit',
};

function resolveResponsive(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ('xs' in o || 'sm' in o || 'md' in o || 'lg' in o) {
      const w = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (w >= 1200 && 'lg' in o) return o.lg;
      if (w >= 900 && 'md' in o) return o.md;
      if (w >= 600 && 'sm' in o) return o.sm;
      return o.xs;
    }
  }
  return v;
}

/** 旧sx指定（余白は8px単位）を通常のstyleへ変換する */
export function sxToStyle(sx?: Sx): React.CSSProperties {
  if (!sx) return {};
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(sx)) {
    const v = resolveResponsive(raw);
    if (v === undefined || v === null) continue;
    if (SPACE_KEYS[key]) {
      const val = typeof v === 'number' ? v * 8 : v === 'auto' ? 'auto' : v;
      for (const prop of SPACE_KEYS[key]) out[prop] = val;
    } else if (key === 'bgcolor' || key === 'backgroundColor' || key === 'color' || key === 'borderColor') {
      out[key === 'bgcolor' ? 'backgroundColor' : key] =
        typeof v === 'string' ? (COLOR_ALIASES[v] ?? v) : v;
    } else if (key === 'fontWeight') {
      out[key] = 'normal'; // ドット字形に太字が無いため合成太字を避ける
    } else {
      out[key] = v;
    }
  }
  return out as React.CSSProperties;
}

interface CommonProps {
  sx?: Sx;
  style?: React.CSSProperties;
  className?: string;
  children?: React.ReactNode;
  [key: string]: unknown;
}

function mergeStyle(props: CommonProps): React.CSSProperties {
  return { ...sxToStyle(props.sx), ...(props.style ?? {}) };
}

export function Box(props: CommonProps & { component?: string }) {
  const { sx, style, className, children, component, ...rest } = props;
  const Tag = (component ?? 'div') as React.ElementType;
  return (
    <Tag className={className} style={mergeStyle(props)} {...rest}>
      {children}
    </Tag>
  );
}

export function Stack(
  props: CommonProps & {
    direction?: 'row' | 'column';
    spacing?: number;
    alignItems?: string;
    justifyContent?: string;
    flexWrap?: string;
  },
) {
  const { sx, style, className, children, direction, spacing, alignItems, justifyContent, flexWrap, ...rest } = props;
  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: direction ?? 'column',
        gap: spacing !== undefined ? spacing * 8 : undefined,
        alignItems, justifyContent, flexWrap: flexWrap as React.CSSProperties['flexWrap'],
        ...mergeStyle(props),
      }}
      {...rest}
    >
      {children}
    </div>
  );
}

const VARIANT_SIZE: Record<string, number> = {
  h4: 32, h5: 32, h6: 16, subtitle1: 16, subtitle2: 16,
  body1: 16, body2: 16, caption: 16, button: 16,
};

export function Typography(
  props: CommonProps & {
    variant?: string; color?: string; gutterBottom?: boolean;
    noWrap?: boolean; component?: string;
  },
) {
  const { sx, style, className, children, variant, color, gutterBottom, noWrap, component, ...rest } = props;
  const Tag = (component ?? 'div') as React.ElementType;
  return (
    <Tag
      className={className}
      style={{
        fontSize: VARIANT_SIZE[variant ?? 'body1'] ?? 16,
        lineHeight: variant === 'h4' || variant === 'h5' ? 1.25 : 1.5,
        color: color ? (COLOR_ALIASES[color] ?? color) : undefined,
        marginBottom: gutterBottom ? 8 : undefined,
        ...(noWrap
          ? { whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis' }
          : {}),
        ...mergeStyle(props),
      }}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function Button(
  props: CommonProps & {
    variant?: string; color?: string; size?: string; disabled?: boolean;
    fullWidth?: boolean; startIcon?: React.ReactNode;
    onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; type?: string;
  },
) {
  const { sx, style, className, children, variant: _v, color, size, disabled, fullWidth, startIcon, onClick, type, ...rest } = props;
  const { pressed, run } = usePressTransition();
  const immediate = /(tbottom-toggle|tbottom-small|tbtn-immediate)/.test(className ?? '');
  const cls = [
    'tbtn',
    color === 'error' ? 'tbtn-error' : '',
    size === 'small' ? 'tbtn-small' : size === 'large' ? 'tbtn-large' : '',
    fullWidth ? 'tbtn-full' : '',
    pressed ? 'tbtn-pressed' : '',
    className ?? '',
  ].join(' ');
  return (
    <button
      type={(type as 'button' | 'submit') ?? 'button'}
      className={cls}
      style={mergeStyle(props)}
      disabled={disabled}
      onClick={(e) => {
        blinkButton(e.currentTarget);
        if (immediate) onClick?.(e);
        else run(() => onClick?.(e));
      }}
      {...rest}
    >
      {startIcon}
      {children}
    </button>
  );
}

export function ButtonBase(props: CommonProps & { onClick?: () => void; disabled?: boolean }) {
  const { sx, style, className, children, onClick, disabled, ...rest } = props;
  return (
    <button
      type="button"
      className={['tbtn', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={(e) => { blinkButton(e.currentTarget); onClick?.(); }}
      disabled={disabled}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton(
  props: CommonProps & {
    size?: string; disabled?: boolean; color?: string; transition?: boolean;
    onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  },
) {
  const { sx, style, className, children, size, disabled, color: _c, transition, onClick, ...rest } = props;
  const { pressed, run } = usePressTransition();
  return (
    <button
      type="button"
      className={['tbtn', 'ticon-btn', size === 'small' ? 'tbtn-small' : '', pressed ? 'tbtn-pressed' : '', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      disabled={disabled}
      onClick={(e) => {
        blinkButton(e.currentTarget);
        if (transition) run(() => onClick?.(e));
        else onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Paper(props: CommonProps & { variant?: string }) {
  const { sx, style, className, children, variant: _v, ...rest } = props;
  return (
    <div className={['tpaper', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function Card(props: CommonProps & { variant?: string }) {
  const { sx, style, className, children, variant: _v, ...rest } = props;
  return (
    <div className={['tcard', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function CardActionArea(
  props: CommonProps & { onClick?: () => void; disabled?: boolean },
) {
  const { sx, style, className, children, onClick, disabled, ...rest } = props;
  return (
    <button
      type="button"
      className={['tcard-action', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={(e) => { blinkButton(e.currentTarget); onClick?.(); }}
      disabled={disabled}
      {...rest}
    >
      {children}
    </button>
  );
}

export function CardContent(props: CommonProps) {
  const { sx, style, className, children, ...rest } = props;
  return (
    <div className={['tcard-content', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function Alert(
  props: CommonProps & { severity?: string; action?: React.ReactNode; onClick?: () => void },
) {
  const { sx, style, className, children, severity, action, onClick, ...rest } = props;
  return (
    <div
      className={['talert', `talert-${severity ?? 'info'}`, className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={onClick}
      {...rest}
    >
      <div className="talert-body">{children}</div>
      {action}
    </div>
  );
}

export function Divider(props: CommonProps) {
  const { sx, style, className, ...rest } = props;
  return <hr className={['tdivider', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest} />;
}

export function List(props: CommonProps & { dense?: boolean; disablePadding?: boolean }) {
  const { sx, style, className, children, dense: _d, disablePadding: _p, ...rest } = props;
  return (
    <ul className={['tlist', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </ul>
  );
}

export function ListItem(
  props: CommonProps & { secondaryAction?: React.ReactNode; onClick?: () => void },
) {
  const { sx, style, className, children, secondaryAction, onClick, ...rest } = props;
  return (
    <li
      className={['tlist-item', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={onClick}
      {...rest}
    >
      {children}
      {secondaryAction}
    </li>
  );
}

export function ListItemText(
  props: CommonProps & { primary?: React.ReactNode; secondary?: React.ReactNode },
) {
  const { sx, style, className, primary, secondary, ...rest } = props;
  return (
    <div className={['tlist-item-main', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      <div>{primary}</div>
      {secondary !== undefined && secondary !== null && secondary !== '' && (
        <div className="tlist-secondary">{secondary}</div>
      )}
    </div>
  );
}

export function Checkbox(
  props: {
    checked?: boolean; disabled?: boolean;
    onChange?: (e: { target: { checked: boolean } }) => void;
  },
) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={!!props.checked}
      className="tcheck"
      disabled={props.disabled}
      onClick={() => props.onChange?.({ target: { checked: !props.checked } })}
    >
      {props.checked ? '×' : ''}
    </button>
  );
}

export function Switch(
  props: {
    checked?: boolean; disabled?: boolean;
    onChange?: (e: { target: { checked: boolean } }) => void;
  },
) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!props.checked}
      className={['tswitch', props.checked ? 'tswitch-on' : ''].join(' ')}
      disabled={props.disabled}
      onClick={() => props.onChange?.({ target: { checked: !props.checked } })}
    >
      <span className="tswitch-thumb" />
    </button>
  );
}

export function FormControlLabel(
  props: {
    control: React.ReactElement; label?: React.ReactNode;
    checked?: boolean; disabled?: boolean;
    onChange?: (e: { target: { checked: boolean } }) => void;
    sx?: Sx;
  },
) {
  const control = React.cloneElement(props.control as React.ReactElement<Record<string, unknown>>, {
    checked: props.checked,
    disabled: props.disabled,
    onChange: props.onChange,
  });
  return (
    <label className="tform-label" style={sxToStyle(props.sx)}>
      {control}
      <span>{props.label}</span>
    </label>
  );
}

export function FormControl(
  props: CommonProps & { fullWidth?: boolean; size?: string; disabled?: boolean },
) {
  const { sx, style, className, children, fullWidth, size: _s, disabled, ...rest } = props;
  return (
    <div
      className={className}
      // exeの無効表示は通常表示と同じため、半透明化しない
      style={{ width: fullWidth ? '100%' : undefined, ...mergeStyle(props) }}
      data-disabled={disabled || undefined}
      {...rest}
    >
      {children}
    </div>
  );
}

export function InputLabel(props: CommonProps) {
  const { sx, style, className, children, ...rest } = props;
  return (
    <span className={['tfield-label', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </span>
  );
}

export function TextField(
  props: CommonProps & {
    label?: string; value?: string | number; type?: string; size?: string;
    variant?: string; error?: boolean; helperText?: string; autoFocus?: boolean;
    disabled?: boolean; fullWidth?: boolean;
    inputProps?: Record<string, unknown>;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  },
) {
  const {
    sx, style, className, label, value, type, size, variant, error, helperText,
    autoFocus, disabled, fullWidth: _fw, inputProps, onChange, onKeyDown, ...rest
  } = props;
  const { style: inputStyle, ...restInputProps } = inputProps ?? {};
  return (
    <label
      className={[
        'tfield',
        size === 'small' ? 'tfield-small' : '',
        variant === 'standard' ? 'tfield-standard' : '',
        error ? 'tfield-error' : '',
        className ?? '',
      ].join(' ')}
      style={mergeStyle(props)}
      {...rest}
    >
      {label && <span className="tfield-label">{label}</span>}
      <input
        className="tfield-input"
        type={type ?? 'text'}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        disabled={disabled}
        style={inputStyle as React.CSSProperties}
        {...restInputProps}
      />
      {helperText && <span className="tfield-helper">{helperText}</span>}
    </label>
  );
}

export function MenuItem(props: { value: string; children?: React.ReactNode }) {
  return <>{props.children}</>;
}

/** 選択はドロップダウンではなく全画面の選択画面で行う（TIMS方式）。
 * シェル内（上部帯と下部黒帯の間）に画面コード＋平体タイトル付きで出し、
 * 選択肢はexeの選択画面同様ベベルボタンの格子、選択中は黄色地凹み。 */
export function Select(
  props: {
    label?: string; value: string; disabled?: boolean; code?: string;
    onChange?: (e: { target: { value: string } }) => void;
    children?: React.ReactNode;
  },
) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const press = usePressTransition();
  const [pressKey, setPressKey] = useState('');
  const items = React.Children.toArray(props.children)
    .filter((c): c is React.ReactElement<{ value: string; children?: React.ReactNode }> =>
      React.isValidElement(c))
    .map((c) => ({ value: c.props.value, label: c.props.children }));
  const current = items.find((i) => i.value === props.value);
  if (open) {
    return (
      <div className="tselect-screen" role="dialog" aria-label={props.label}>
        <div className="tselect-title-row">
          <span className="tselect-code">{props.code ?? 'C07AA'}</span>
          <span className="ttitle">{props.label ?? '選択'}</span>
        </div>
        <div className="tselect-screen-body">
          <div className="tselect-grid">
            {items.map((i) => {
              const selected = i.value === (pending ?? props.value);
              return (
                <button
                  key={i.value}
                  type="button"
                  className={['tbtn', 'tselect-item', selected ? 'tbtn-selected' : ''].join(' ')}
                  aria-pressed={selected}
                  onClick={() => setPending(i.value)}
                >
                  {i.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="toperation-row">
          <button
            type="button"
            className={press.pressed && pressKey === 'back' ? 'tbtn tbtn-pressed' : 'tbtn'}
            onClick={() => { setPressKey('back'); press.run(() => setOpen(false)); }}
          >
            戻る
          </button>
          <button
            type="button"
            className={[
              'tbtn',
              pending === null ? '' : 'tbtn-set-blink',
              press.pressed && pressKey === 'set' ? 'tbtn-pressed' : '',
            ].join(' ')}
            disabled={pending === null}
            onClick={() => {
              setPressKey('set');
              press.run(() => {
                setOpen(false);
                if (pending !== null) props.onChange?.({ target: { value: pending } });
              });
            }}
          >
            設定
          </button>
        </div>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={press.pressed ? 'tbtn tselect-btn tbtn-pressed' : 'tbtn tselect-btn'}
      disabled={props.disabled}
      onClick={() => press.run(() => { setPending(null); setOpen(true); })}
    >
      <span>{current?.label ?? props.value}</span>
      <span aria-hidden="true">▼</span>
    </button>
  );
}

export function Tooltip(props: { title?: string; children?: React.ReactNode }) {
  return <span title={props.title}>{props.children}</span>;
}

export function CircularProgress(props: { size?: number }) {
  return (
    <span
      className="tprogress"
      role="progressbar"
      aria-label="読み込み中"
      style={props.size ? { width: props.size, height: props.size } : undefined}
    />
  );
}

export function Grid(
  props: CommonProps & {
    container?: boolean; spacing?: number;
    size?: number | { xs?: number; sm?: number; md?: number; lg?: number };
  },
) {
  const { sx, style, className, children, container, spacing, size, ...rest } = props;
  if (container) {
    return (
      <div
        className={['tgrid', className ?? ''].join(' ')}
        style={{
          margin: spacing ? -spacing * 4 : undefined,
          ...mergeStyle(props),
        }}
        {...rest}
      >
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(child as React.ReactElement<Record<string, unknown>>, {
                __gridSpacing: spacing,
              })
            : child,
        )}
      </div>
    );
  }
  const sizes = typeof size === 'number' ? { xs: size } : (size ?? {});
  const pct = (n?: number) => (n === undefined ? undefined : `${(n / 12) * 100}%`);
  const spacingPad = (props as Record<string, unknown>).__gridSpacing as number | undefined;
  return (
    <div
      className={['tgrid-item', className ?? ''].join(' ')}
      style={
        {
          '--xs': pct(sizes.xs) ?? '100%',
          '--sm': pct(sizes.sm),
          '--md': pct(sizes.md),
          '--lg': pct(sizes.lg),
          padding: spacingPad ? spacingPad * 4 : undefined,
          ...mergeStyle(props),
        } as React.CSSProperties
      }
      {...rest}
    >
      {children}
    </div>
  );
}

/** 旧useMediaQuery相当 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

// ---- アイコン代替（文字のみ） ----
function Glyph(props: { text: string; sx?: Sx }) {
  return <span style={{ lineHeight: 1, ...sxToStyle(props.sx) }} aria-hidden="true">{props.text}</span>;
}
export const AddIcon = (p: { sx?: Sx }) => <Glyph text="＋" sx={p.sx} />;
export const RemoveIcon = (p: { sx?: Sx }) => <Glyph text="−" sx={p.sx} />;
export const EditIcon = (p: { sx?: Sx }) => <Glyph text="編集" sx={p.sx} />;
export const PersonAddIcon = (p: { sx?: Sx }) => <Glyph text="＋" sx={p.sx} />;
export const ArrowBackIcon = (p: { sx?: Sx }) => <Glyph text="←" sx={p.sx} />;
export const ShoppingCartIcon = (p: { sx?: Sx }) => <Glyph text="カート" sx={p.sx} />;
export const ManageAccountsIcon = (p: { sx?: Sx }) => <Glyph text="管理" sx={p.sx} />;
export const ScreenLockPortraitIcon = (p: { sx?: Sx; color?: string }) => (
  <Glyph text="消灯防止" sx={p.sx} />
);
export const VolumeUpIcon = (p: { sx?: Sx }) => <Glyph text="音ON" sx={p.sx} />;
export const VolumeOffIcon = (p: { sx?: Sx }) => <Glyph text="音OFF" sx={p.sx} />;
export const DeleteIcon = (p: { sx?: Sx }) => <Glyph text="削除" sx={p.sx} />;
export const DownloadIcon = (p: { sx?: Sx }) => <Glyph text="↓" sx={p.sx} />;
