# Create your first detection

A detection is three objects that point at each other:

- a **threat** is what an attacker does, with its ATT&CK techniques;
- an **objective** is what you want to detect about it;
- a **rule** is the query that detects it, for each platform. Its `detection_model` is the objective.

```opentide-rule
name: Suspicious LSASS access
metadata:
  schema: rule::1.0
  tlp: amber
detection_model: 04149254-2a5b-4c1e-9f0e-3c1d2b5a6e7f
configurations:
  sentinel:
    query: |
      DeviceProcessEvents
      | where FileName =~ "procdump.exe"
      | where ProcessCommandLine has "lsass"
```

**New Rule…** writes the file, opens it and puts the cursor on the first placeholder. Save it, and it is in the **Catalogue**.
