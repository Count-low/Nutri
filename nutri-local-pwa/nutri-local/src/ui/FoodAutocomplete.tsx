import { useEffect, useMemo, useState } from 'react';
import type { FoodRow } from '../domain/journal.ts';

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').trim();

export function FoodAutocomplete({
  foods, selectedId, onSelect, placeholder = 'Tape au moins 3 caractères…', label = 'Aliment',
}: {
  foods: FoodRow[];
  selectedId: string;
  onSelect: (food: FoodRow | null) => void;
  placeholder?: string;
  label?: string;
}) {
  const selected = foods.find(food => food.id === selectedId) ?? null;
  const [query, setQuery] = useState(selected?.name ?? '');
  const [open, setOpen] = useState(false);

  useEffect(() => { setQuery(selected?.name ?? ''); }, [selected?.id, selected?.name]);

  const results = useMemo(() => {
    const q = normalize(query);
    if (q.length < 3 || selected) return [];
    return foods
      .map(food => ({ food, name: normalize(food.name) }))
      .filter(x => x.name.includes(q))
      .sort((a,b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) || a.food.name.localeCompare(b.food.name, 'fr'))
      .slice(0, 10)
      .map(x => x.food);
  }, [foods, query, selected]);

  return (
    <div className="autocomplete">
      <input type="search" role="combobox" aria-label={label}
        aria-expanded={open && results.length > 0} aria-autocomplete="list" autoComplete="off"
        value={query} placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={event => { setQuery(event.target.value); setOpen(true); onSelect(null); }}
      />
      {open && query.trim().length >= 3 && !selected && (
        <div className="autocomplete-list" role="listbox">
          {results.length ? results.map(food => (
            <button type="button" className="autocomplete-option" role="option" aria-selected={false} key={food.id}
              onMouseDown={event => event.preventDefault()}
              onClick={() => { onSelect(food); setQuery(food.name); setOpen(false); }}>
              <span><b>{food.name}</b><small>{food.kind === 'recipe' ? 'Recette' : food.origin === 'manual' ? 'Personnalisé' : food.origin === 'off_copy' ? 'Open Food Facts' : 'Ciqual 2025'}</small></span>
              <strong>{food.kcal_100 === null ? '—' : Math.round(food.kcal_100) + ' kcal'}</strong>
            </button>
          )) : <p className="autocomplete-empty">Aucun résultat. Vérifie le nom dans « Aliments ».</p>}
        </div>
      )}
      {open && query.trim().length > 0 && query.trim().length < 3 && !selected && (
        <p className="autocomplete-hint">Saisis encore {3 - query.trim().length} caractère(s) pour rechercher.</p>
      )}
      {selected && <button type="button" className="autocomplete-clear" onClick={() => { onSelect(null); setQuery(''); setOpen(true); }}>Changer l’aliment</button>}
    </div>
  );
}
