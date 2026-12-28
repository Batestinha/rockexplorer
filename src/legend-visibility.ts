import type {LegendToggle} from './MapLegend.js';

/** Each key is one independent renderer preference. Apply section changes in a single update. */
export interface VisibilityGroup<K extends string> {
  toggle: LegendToggle;
  row: (key: K) => LegendToggle;
}

export function visibilityGroup<K extends string>(
  id: string, keys: readonly K[], enabled: (key: K) => boolean,
  apply: (visible: K[]) => void, initially: (key: K) => boolean = () => true,
): VisibilityGroup<K> {
  const visible = keys.filter(enabled);
  // Only the selection to restore lives here. The renderer remains the source of truth.
  const storageKey = 'rockexplorer-legend-restore-v1:' + id;
  return {
    toggle: {
      checked: visible.length > 0,
      onChange(on) {
        if (on === (visible.length > 0)) return;
        if (!on) {
          try { localStorage.setItem(storageKey, JSON.stringify(visible)); } catch { /* Optional. */ }
          apply([]);
          return;
        }
        let restored: K[] = [];
        try {
          const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
          if (Array.isArray(saved)) restored = keys.filter(key => saved.includes(key));
        } catch { /* Fall back to the group's normal selection. */ }
        apply(restored.length ? restored : keys.filter(initially));
      },
    },
    row: key => ({
      checked: enabled(key),
      onChange: on => apply(keys.filter(k => k === key ? on : enabled(k))),
    }),
  };
}
