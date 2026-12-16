#!/usr/bin/env python3
"""Decode a saved Dataverse read_query result (webresource rows incl. base64 content) into src/ and update manifest."""
import json, base64, sys, os
repo = '/home/user/sitelap'
res = json.load(open(sys.argv[1]))
mf = os.path.join(repo, 'manifest.json')
manifest = json.load(open(mf)) if os.path.exists(mf) else {}
for r in res:
    name = r['name']; rel = name.replace('crf9c_/', '', 1)
    path = os.path.join(repo, 'src', rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = base64.b64decode(r['content'])
    open(path, 'wb').write(data)
    manifest[name] = {'id': r['webresourceid'], 'type': r['webresourcetype'], 'modifiedon': r['modifiedon'], 'bytes': len(data)}
    print(f"{len(data):>9}  {name}")
json.dump(dict(sorted(manifest.items())), open(mf, 'w'), indent=1)
