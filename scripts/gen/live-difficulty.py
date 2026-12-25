# Canlı istatistikten zorluk ayarı (yalnız sayı yazdırır, soru metni yok).
# Kural: en az 5 kişinin cevapladığı şıklı soru; herkes bildiyse bir kademe kolaylaşır,
# kimse bilemediyse bir kademe zorlaşır (zaten zorsa incelemeye alınır).
# Kullanım: python scripts/gen/live-difficulty.py [stats.jsonl] [--apply] [--since 2026-12-25]
import json, os, sys, glob, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
args = [a for a in sys.argv[1:] if not a.startswith('--')]
stats_file = args[0] if args else os.path.join(ROOT, '.data/live/stats.jsonl')
apply = '--apply' in sys.argv
since = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--since=')), '')
MIN = 5
DOWN = {'hard': 'medium', 'medium': 'easy'}
UP = {'easy': 'medium', 'medium': 'hard'}

files = sorted(glob.glob(os.path.join(ROOT, 'data/questions/*.json')))
bank = {}
for f in files:
    for q in json.load(open(f, encoding='utf8')):
        bank[q['id']] = (f, q)

entries = [json.loads(l) for l in open(stats_file, encoding='utf8') if l.strip()]
entries = [e for e in entries if e['ts'] >= since]
agg = collections.defaultdict(lambda: {'shown': 0, 'correct': 0, 'answered': 0, 'answeredKnown': True, 'n': 0})
for e in entries:
    a = agg[e['questionId']]
    a['n'] += 1
    a['shown'] += e['shown']
    a['correct'] += e['correct']
    if 'answered' in e:
        a['answered'] += e['answered']
    else:
        a['answeredKnown'] = False

res = collections.Counter()
changes, review = [], []
for qid, a in agg.items():
    if qid not in bank:
        res['bankada yok'] += 1
        continue
    f, q = bank[qid]
    if q.get('type') in ('number', 'final') or not q.get('options'):
        res['şıksız (sayı/final)'] += 1
        continue
    # cevaplayan sayısı: kayıtta varsa o; yoksa herkes bildiyse cevaplayan = doğru sayısı (kesin), aksi halde bilinmiyor
    if a['answeredKnown']:
        answered = a['answered']
    elif a['correct'] == a['shown']:
        answered = a['correct']
    else:
        answered = None
    if a['correct'] == a['shown'] and a['correct'] >= MIN:
        if q['difficulty'] in DOWN:
            changes.append((f, qid, q['difficulty'], DOWN[q['difficulty']]))
            res['herkes bildi → kolaylaştı'] += 1
        else:
            res['herkes bildi, zaten kolay'] += 1
    elif a['correct'] == 0:
        if answered is None:
            res['kimse bilemedi ama cevaplayan sayısı kayıtta yok'] += 1
        elif answered >= MIN:
            if q['difficulty'] in UP:
                changes.append((f, qid, q['difficulty'], UP[q['difficulty']]))
                res['kimse bilemedi → zorlaştı'] += 1
            else:
                review.append(qid)
                res['kimse bilemedi, zaten zor → inceleme'] += 1
        else:
            res['5 kişiden az cevapladı'] += 1
    elif max(a['shown'], answered or 0) < MIN:
        res['5 kişiden az'] += 1
    else:
        res['karışık sonuç (değişiklik yok)'] += 1

print(json.dumps({'kayıt': len(entries), 'soru': len(agg), **res, 'değişen': len(changes), 'inceleme': len(review)}, ensure_ascii=False))
if apply:
    by_file = collections.defaultdict(dict)
    for f, qid, old, new in changes:
        by_file[f][qid] = new
    for f, m in by_file.items():
        data = json.load(open(f, encoding='utf8'))
        for q in data:
            if q['id'] in m:
                q['difficulty'] = m[q['id']]
        with open(f, 'w', encoding='utf8', newline='\n') as h:
            h.write(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    rv = os.path.join(ROOT, 'data/review/live-review.json')
    os.makedirs(os.path.dirname(rv), exist_ok=True)
    json.dump({'reason': 'canlıda kimse bilemedi, zaten zor', 'ids': review}, open(rv, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
