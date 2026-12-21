import re,os,sys
root='assets/js'
bad=[]
exp_cache={}
def exports(p):
    if p in exp_cache: return exp_cache[p]
    s=open(p,encoding='utf-8',errors='ignore').read()
    names=set(re.findall(r'export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z0-9_$]+)',s))
    for m in re.finditer(r'export\s*\{([^}]*)\}',s):
        for n in m.group(1).split(','):
            n=n.strip()
            if not n: continue
            names.add(n.split(' as ')[-1].strip())
    if re.search(r'export\s+default',s): names.add('default')
    if re.search(r'export\s*\*',s): names.add('*')
    exp_cache[p]=names; return names
for d,_,fs in os.walk(root):
    for f in fs:
        if not f.endswith('.js'): continue
        p=os.path.join(d,f); s=open(p,encoding='utf-8',errors='ignore').read()
        for m in re.finditer(r'import\s*\{([^}]*)\}\s*from\s*["\'](\.[^"\']+)["\']',s):
            t=os.path.normpath(os.path.join(d,m.group(2)))
            if not os.path.exists(t): bad.append((p,'MISSING FILE',m.group(2))); continue
            ex=exports(t)
            if '*' in ex: continue
            for n in m.group(1).split(','):
                n=n.strip().split(' as ')[0].strip()
                if n and n not in ex: bad.append((p,n,m.group(2)))
for b in bad: print(b)
print(len(bad))
