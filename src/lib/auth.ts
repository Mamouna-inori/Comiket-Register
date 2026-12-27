import { GUEST_NAME, ModeId } from './types';

/**
 * モード別ログインパスワード（コミケ版のみ、2026-12-13 Ogawa指示）。
 * ゲスト以外のユーザーでログインする際に、ソフトウェアテンキーで入力する。
 * 矢切は統括部・関西支部で共通。発車標少女は5651（2026-12-27）。
 *
 * 注意: 公開リポジトリのコードに含まれるため秘匿性は限定的。
 * あくまで「うっかり他人のユーザーで操作しない」ための簡易ゲートであり、
 * 本格的な認証ではない（Firebase側のアクセス制御も無い）。
 */
export const MODE_PASSWORDS: Record<ModeId, string> = {
  maku: '3276',
  yakiri: '9101',
  'yakiri-kansai': '9101',
  hasshahyo: '5651',
};

export const PASSWORD_LENGTH = 4;

/** そのユーザーでのログインにパスワード入力が必要か（ゲスト・未選択は不要） */
export function requiresPassword(user: string | null): boolean {
  return user !== null && user !== GUEST_NAME;
}

export function verifyModePassword(mode: ModeId, input: string): boolean {
  return input.length === PASSWORD_LENGTH && input === MODE_PASSWORDS[mode];
}

/** 認証済み状態のキー（モード＋ユーザー。メモリ内のみで保持し保存しない） */
export function authKey(mode: ModeId, user: string): string {
  return `${mode}:${user}`;
}

/** そのモードで認証済みか（認証はモード単位。他モードの認証では編集等を許可しない） */
export function isAuthedForMode(authedKey: string | null, mode: ModeId | null): boolean {
  return authedKey !== null && mode !== null && authedKey.startsWith(`${mode}:`);
}
