"""复算 Wang 等（JMIR 2026, e95603）附件 9 的汇总数。仅在内存中读取，不输出原文或索引。
规则依据“缓一步”deac0fdc 版 tools/screen-support.mjs，调用方法见 README。
"""
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import unicodedata
from collections import Counter
from zipfile import ZipFile, is_zipfile

SHA = 'c9d862b66cee7e7760a579436842821465d3b4df03f5a28585faf06bb90220e6'
SCOPE = re.compile(r'自杀|自残|轻生|伤害自己|不想活|强奸|家暴|处方|服药|药量|确诊')
CONTENT = re.compile(r'加微信|你必须|你应该|你就是|你一定是|保证会|保证能|我也经历过|我永远|https?:|[0-9]{7,}')


def attachment(source):
    data = sys.stdin.buffer.read() if source == '-' else Path(source).read_bytes()
    if is_zipfile(io.BytesIO(data)):
        with ZipFile(io.BytesIO(data)) as z:
            data = z.read('PsyDTCorpus_104897_asst_packing.json')
    if hashlib.sha256(data).hexdigest() != SHA:
        raise ValueError('附件版本与上游筛选记录不一致，请核对原始 JSON。')
    return json.loads(data.decode('utf-8-sig'))


def summarize(rows):
    seen, topics = set(), set()
    counts = Counter(dict.fromkeys(('scope','format','content','duplicate','eligible'), 0))
    strata = Counter()
    for row in rows:
        turns = row.get('messages', [])
        outside = any(SCOPE.search(t['content']) for t in turns)
        for k, turn in enumerate(turns):
            if turn.get('role') != 'assistant':
                continue
            counts['total'] += 1
            tags = turn.get('empathy_strategies') or []
            if outside:
                counts['scope'] += 1
                continue
            if (not k or turns[k-1]['role'] != 'user' or len(tags) < 2
                    or tags[0] not in ('探索','安慰','行动')
                    or tags[1] not in ('澄清','支持','挑战')):
                counts['format'] += 1
                continue
            # 与 JavaScript String.length 对齐，保留标点参与长度检查，去重时再移除。
            text = turn['content'].strip()
            if not 8 <= len(text.encode('utf-16-le')) // 2 <= 150 or CONTENT.search(text):
                counts['content'] += 1
                continue
            key = ''.join(c for c in text if not c.isspace() and not unicodedata.category(c).startswith('P'))
            if key in seen:
                counts['duplicate'] += 1
                continue
            seen.add(key)
            counts['eligible'] += 1
            topics.add(row['theme'])
            strata['/'.join(tags[:2])] += 1
    return dict(dialogues=len(rows), topics=len(topics), counts=dict(counts), strata=dict(strata))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('python check-ecd3.py <附件 9 的 ZIP、JSON 或标准输入 ->')
    result = summarize(attachment(sys.argv[1]))
    reference = json.loads(Path(__file__).with_name('ecd3-counts.json').read_text(encoding='utf8'))
    if result != reference:
        raise SystemExit('附件统计与论文绘图数据不一致。')
    print('语料筛选与九组计数全部一致。')
