# Stok raporu: kategori × zorluk için toplam ve host'un görmediği soru sayısı; sayı tahmini ayrı.
# Soru metni yazdırmaz. Kullanım: python scripts/gen/stock.py [hosts.json] [host adı] > rapor.md
import json, sys, os, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
hosts_file = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.data/live/hosts.json')
host_name = sys.argv[2] if len(sys.argv) > 2 else 'Göktürk'
seen = set()
if os.path.exists(hosts_file):
    for p in json.load(open(hosts_file, encoding='utf8'))['profiles']:
        if p['name'] == host_name:
            seen = {qid for qid, _ in p['history']}

cats = json.load(open(os.path.join(ROOT, 'data/categories.json'), encoding='utf8'))
by_id = {c['id']: c for c in cats}
def top(c):
    while c.get('parent'):
        c = by_id[c['parent']]
    return c
def round_of(c):
    while c:
        if c.get('round'):
            return c['round']
        c = by_id.get(c.get('parent')) if c.get('parent') else None
    return 'classic'

rows = collections.OrderedDict()
number = collections.Counter()
number_kind = collections.Counter()
for c in cats:
    if c.get('testOnly') or c['id'].startswith('test') or not c.get('parent'):
        continue
    f = os.path.join(ROOT, 'data/questions', c.get('file') or f"{c['id']}.json")
    if not os.path.exists(f):
        continue
    qs = [q for q in json.load(open(f, encoding='utf8')) if q.get('category') == c['id']]
    for q in qs:
        un = q['id'] not in seen
        if q.get('type') == 'number':
            k = q.get('kind', '?')
            number['total'] += 1; number['unseen'] += un
            number_kind[(k, 'total')] += 1; number_kind[(k, 'unseen')] += un
            number[(q['difficulty'], 'total')] += 1; number[(q['difficulty'], 'unseen')] += un
            continue
        r = 'final' if q.get('type') == 'final' else round_of(c)
        key = (r, top(c)['name'], c['name'], c['id'])
        d = rows.setdefault(key, collections.Counter())
        d[(q['difficulty'], 'total')] += 1
        d[(q['difficulty'], 'unseen')] += un
        d['total'] += 1; d['unseen'] += un

out = [f'# Stok ({host_name}: {len(seen)} soru görülmüş)\n']
for r in ('classic', 'fun', 'final'):
    out.append(f'\n## {r}\n\n| Kategori | Toplam (görülmemiş) | Kolay | Orta | Zor |\n|---|---|---|---|---|')
    tot = collections.Counter()
    for (rr, parent, name, cid), d in rows.items():
        if rr != r:
            continue
        cell = lambda k: f"{d[(k,'total')]} ({d[(k,'unseen')]})"
        out.append(f"| {parent} / {name} | {d['total']} ({d['unseen']}) | {cell('easy')} | {cell('medium')} | {cell('hard')} |")
        tot.update(d)
    out.append(f"| **Toplam** | **{tot['total']} ({tot['unseen']})** | {tot[('easy','total')]} ({tot[('easy','unseen')]}) | {tot[('medium','total')]} ({tot[('medium','unseen')]}) | {tot[('hard','total')]} ({tot[('hard','unseen')]}) |")
out.append(f"\n## Sayı tahmini\n\nToplam {number['total']} (görülmemiş {number['unseen']}); "
           + ', '.join(f"{k}: {number_kind[(k,'total')]} ({number_kind[(k,'unseen')]})" for k in sorted({k for k, _ in number_kind}))
           + '; ' + ', '.join(f"{d}: {number[(d,'total')]} ({number[(d,'unseen')]})" for d in ('easy', 'medium', 'hard')))
json.dump({'rows': [{'round': k[0], 'parent': k[1], 'name': k[2], 'id': k[3], **{f'{a}_{b}': v[(a, b)] for a in ('easy', 'medium', 'hard') for b in ('total', 'unseen')}, 'total': v['total'], 'unseen': v['unseen']} for k, v in rows.items()],
           'number': {'total': number['total'], 'unseen': number['unseen'], **{f'{k}_{b}': number_kind[(k, b)] for k in ('year', 'quantity') for b in ('total', 'unseen')}}},
          open(os.path.join(ROOT, '.data/live/stock.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('\n'.join(out))
