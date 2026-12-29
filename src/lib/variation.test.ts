import { describe, expect, it } from 'vitest';
import {
  Item, addVariationSelection, findVariationItem, itemVariation, normalizeItem,
  registerEntries, variationAxisValues,
} from './types';

const base: Item = {
  id: 'a', name: '通常品', price: 800, stock: 1,
  recipient: '方向幕量産者', updatedAt: 0, updatedBy: 'x',
};
const v = (id: string, axis1: string, axis2?: string): Item => ({
  ...base, id, name: `バスステ${axis1}${axis2 ?? ''}`,
  variationGroup: 'バスステッカー',
  variationAxis1Name: '営業所', variationAxis1: axis1,
  variationAxis2Name: '色', variationAxis2: axis2,
});

describe('バリエーション', () => {
  it('グループ集約は初出位置で1項目になる', () => {
    const items = [base, v('1', '高津', '白'), v('2', '高津', '橙'), { ...base, id: 'b' }, v('3', '瀬田', '白')];
    const entries = registerEntries(items);
    expect(entries.map((e) => e.kind)).toEqual(['item', 'group', 'item']);
    const group = entries[1];
    expect(group.kind === 'group' && group.items.map((i) => i.id)).toEqual(['1', '2', '3']);
  });

  it('軸値一覧と組み合わせ検索（色なし含む）', () => {
    const items = [v('1', '高津', '白'), v('2', '高津', '橙'), v('3', '小型車')];
    expect(variationAxisValues(items, 1)).toEqual(['高津', '小型車']);
    expect(variationAxisValues(items, 2)).toEqual(['白', '橙']);
    expect(findVariationItem(items, '高津', '橙')?.id).toBe('2');
    expect(findVariationItem(items, '小型車', '')?.id).toBe('3');
    expect(findVariationItem(items, '瀬田', '白')).toBeNull();
  });

  it('複数選択の確定は各1個加算し、既存カート分にも加算する', () => {
    const items = [v('1', '高津', '白'), v('2', '瀬田', '橙'), v('3', '小型車')];
    expect(addVariationSelection({}, items)).toEqual({ '1': 1, '2': 1, '3': 1 });
    expect(addVariationSelection({ '1': 2, other: 1 }, [items[0]]))
      .toEqual({ '1': 3, other: 1 });
    expect(addVariationSelection({ '1': 1 }, [])).toEqual({ '1': 1 });
  });

  it('グループ名なし・値引きは通常品目扱い', () => {
    expect(itemVariation(base)).toBeNull();
    expect(itemVariation({ ...v('1', '高津', '白'), kind: 'discount' })).toBeNull();
  });

  it('normalizeItemは空白を落とし、グループなしでは軸も落とす', () => {
    const n = normalizeItem({ ...v('1', ' 高津 ', ' 白 '), variationGroup: ' バスステッカー ' });
    expect(n.variationGroup).toBe('バスステッカー');
    expect(n.variationAxis1).toBe('高津');
    const cleared = normalizeItem({ ...v('1', '高津', '白'), variationGroup: '  ' });
    expect(cleared.variationGroup).toBeUndefined();
    expect(cleared.variationAxis1).toBeUndefined();
  });
});
