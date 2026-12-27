import { describe, expect, it } from 'vitest';
import { authKey, isAuthedForMode, requiresPassword, verifyModePassword } from './auth';

describe('モード別パスワード', () => {
  it('まくは3276、矢切は統括部・関西支部共通で9101', () => {
    expect(verifyModePassword('maku', '3276')).toBe(true);
    expect(verifyModePassword('yakiri', '9101')).toBe(true);
    expect(verifyModePassword('yakiri-kansai', '9101')).toBe(true);
  });

  it('発車標少女は5651', () => {
    expect(verifyModePassword('hasshahyo', '5651')).toBe(true);
    expect(verifyModePassword('hasshahyo', '9101')).toBe(false);
  });

  it('他モードのパスワード・誤入力・桁数違いは弾く', () => {
    expect(verifyModePassword('maku', '9101')).toBe(false);
    expect(verifyModePassword('yakiri', '3276')).toBe(false);
    expect(verifyModePassword('maku', '327')).toBe(false);
    expect(verifyModePassword('maku', '32760')).toBe(false);
    expect(verifyModePassword('maku', '')).toBe(false);
  });

  it('ゲストと未選択はパスワード不要、それ以外は必要', () => {
    expect(requiresPassword('ゲスト')).toBe(false);
    expect(requiresPassword(null)).toBe(false);
    expect(requiresPassword('まもうな')).toBe(true);
  });

  it('認証はモード単位で、他モードの認証ではそのモードを認証済みにしない', () => {
    expect(isAuthedForMode(authKey('maku', 'まもうな'), 'maku')).toBe(true);
    expect(isAuthedForMode(authKey('maku', 'まもうな'), 'yakiri')).toBe(false);
    expect(isAuthedForMode(authKey('yakiri', 'ミチザワ'), 'yakiri-kansai')).toBe(false);
    expect(isAuthedForMode(null, 'maku')).toBe(false);
    expect(isAuthedForMode(authKey('maku', 'まもうな'), null)).toBe(false);
  });

  it('認証キーはモードとユーザーの組み合わせで区別される', () => {
    expect(authKey('maku', 'まもうな')).not.toBe(authKey('yakiri', 'まもうな'));
    expect(authKey('maku', 'まもうな')).not.toBe(authKey('maku', 'Azusa'));
  });
});
