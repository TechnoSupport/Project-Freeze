#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PROJECT_DIR=$(cd -- "$SCRIPT_DIR/.." && pwd)

if [[ -f "$PROJECT_DIR/config/project-freeze.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$PROJECT_DIR/config/project-freeze.env"
  set +a
fi

PYTHON_BIN=${PYTHON_BIN:-$PROJECT_DIR/.venv/bin/python3}

echo "Stopping the service so it does not compete for the I2C bus..."
sudo systemctl stop project-freeze
trap 'sudo systemctl start project-freeze' EXIT

echo "I2C devices (expected with default setup: 24 PN532, 40 PCA9685, 44 INA260):"
i2cdetect -y 1

echo "INA260 readings:"
"$PYTHON_BIN" "$PROJECT_DIR/src/hardware/power.py"

if [[ ${RFID_TRANSPORT:-i2c} != disabled ]]; then
  echo "PN532 firmware and a 2-second tag scan using ${RFID_TRANSPORT:-i2c}:"
  "$PYTHON_BIN" "$PROJECT_DIR/src/hardware/rfid.py" 2
fi

echo "Hardware checks completed. The service will now restart with the pump commanded off first."
