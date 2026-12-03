import os
import sys
import uvicorn

root_dir = os.path.dirname(os.path.abspath(__file__))
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)
packages_dir = os.path.join(root_dir, "packages")
if packages_dir not in sys.path:
    sys.path.insert(0, packages_dir)

if __name__ == "__main__":
    uvicorn.run("apps.api.main:app", host="127.0.0.1", port=8000, log_level="info")
