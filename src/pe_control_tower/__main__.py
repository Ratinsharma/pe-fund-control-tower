"""Allow `python -m pe_control_tower` invocation."""

import sys
from pe_control_tower.cli import main

if __name__ == "__main__":
    sys.exit(main())
