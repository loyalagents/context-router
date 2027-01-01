'use client';

import { DemoIcon } from './DemoShell';

export function contextText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join(' · ');
  return JSON.stringify(value, null, 2) ?? '';
}

export function ContextFilters({
  search,
  category,
  categories,
  interacting,
  setSearch,
  setCategory,
  placeholder = 'Search your context',
  maxLength,
  action,
}: {
  search: string;
  category: string;
  categories: string[];
  interacting: boolean;
  setSearch: (value: string) => void;
  setCategory: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  /** Rendered between the search box and the category filter. */
  action?: React.ReactNode;
}) {
  return (
    <>
      <label className="demo-search">
        <DemoIcon name="search" />
        <input
          aria-label="Search your context"
          placeholder={placeholder}
          maxLength={maxLength}
          value={search}
          disabled={interacting}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </label>
      {action}
      <select
        className="demo-category-select"
        aria-label="Context category"
        value={category}
        disabled={interacting}
        onChange={(event) => {
          setCategory(event.target.value);
        }}
      >
        <option value="">All categories</option>
        {categories.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </>
  );
}

export function ContextList<T extends { id: string; category?: string | null; value: unknown }>({
  categories,
  filtering,
  ordered,
  selected,
  interacting,
  choose,
  empty,
  groups,
  renderItem,
}: {
  categories: string[];
  filtering: boolean;
  ordered: T[];
  selected?: T;
  interacting: boolean;
  choose: (id: string) => void;
  empty: React.ReactNode;
  /** Replaces category grouping. Its members must follow the order of `ordered`. */
  groups?: { name: string; members: T[] }[];
  renderItem?: (item: T) => React.ReactNode;
}) {
  return (
    <section className="demo-context-list" aria-label="Saved context">
      <div className="demo-list-heading">
        {ordered.length} {ordered.length === 1 ? 'memory' : 'memories'}
        {filtering ? ' found' : ''}
      </div>
      {ordered.length
        ? (
            groups ??
            categories.map((name) => ({
              name,
              members: ordered.filter((item) => (item.category || 'Other') === name),
            }))
          ).map(({ name, members }) => {
            if (!members.length) return null;
            return (
              <div key={name} className="demo-category-group">
                <h2 className="demo-category-heading">
                  {name} <span>{members.length}</span>
                </h2>
                {members.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className="demo-context-row"
                    tabIndex={selected?.id === item.id ? 0 : -1}
                    aria-pressed={selected?.id === item.id}
                    disabled={interacting && item.id !== selected?.id}
                    onClick={() => choose(item.id)}
                    onKeyDown={(event) => {
                      if (interacting || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key))
                        return;
                      event.preventDefault();
                      const index = ordered.findIndex((row) => row.id === item.id);
                      const next =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? ordered.length - 1
                            : Math.max(
                                0,
                                Math.min(
                                  ordered.length - 1,
                                  index + (event.key === 'ArrowDown' ? 1 : -1),
                                ),
                              );
                      choose(ordered[next].id);
                      const buttons = event.currentTarget
                        .closest('section')
                        ?.querySelectorAll<HTMLButtonElement>('.demo-context-row');
                      buttons?.[next]?.focus();
                    }}
                  >
                    {renderItem ? (
                      renderItem(item)
                    ) : (
                      <span className="demo-context-value">{contextText(item.value)}</span>
                    )}
                  </button>
                ))}
              </div>
            );
          })
        : empty}
    </section>
  );
}
