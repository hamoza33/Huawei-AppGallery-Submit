#!/usr/bin/env python3
import json, os, sys
from loguru import logger
logger.remove()
from androguard.misc import AnalyzeAPK

apk = sys.argv[1]
_, dexes, analysis = AnalyzeAPK(apk)
labels = {}
evidence = []

def label_for(class_name, field_context):
    text = (class_name + " " + field_context).lower()
    if "splash" in text: return "Splash"
    if "reward" in text: return "Rewarded"
    if "interst" in text or "fullscreen" in text or "fullid" in text: return "Interstitial"
    if "banner" in text: return "Banner"
    if "native" in text: return "Native"
    if "roll" in text: return "Roll"
    return None

pattern = __import__('re').compile(r'^[a-z][0-9][a-z0-9]{8}$')
for string in analysis.get_strings():
    value = string.get_value()
    if not pattern.match(value): continue
    for item in string.get_xref_from():
        method = item[-1]
        class_name = method.class_name
        field_context = ""
        raw_method = method.get_method()
        if raw_method and raw_method.get_code():
            instructions = list(raw_method.get_instructions_idx())
            for idx, ins in instructions:
                output = ins.get_output()
                if value in output:
                    nearby = [other.get_output() for j, other in instructions if idx <= j <= idx + 20]
                    field_context = " ".join(nearby)
                    break
        label = label_for(class_name, field_context)
        if label and label not in labels:
            labels[label] = value
            evidence.append({"label": label, "id": value, "className": class_name, "method": method.name, "context": field_context[:500]})

order = ["Splash", "Rewarded", "Interstitial", "Banner", "Native", "Roll"]
ordered = {key: labels[key] for key in order if key in labels}
for key in sorted(labels):
    if key not in ordered: ordered[key] = labels[key]
print(json.dumps({"adUnits": ordered, "evidence": evidence}, separators=(",", ":")))
