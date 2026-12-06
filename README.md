# Project Freeze

Raspberry Pi dashboard and hardware controller for the NASA HUNCH Project Freeze prototype.

## What is included

- DHT22 temperature monitoring and PCA9685 pump PWM control.
- INA260 voltage, current, power, and integrated energy logging. The primary sensor defaults to `0x44`; add a second configured address with `INA260_ADDRESSES=0x44,0x45`.
- PN532 tag assignment and scan-in/scan-out inventory with persistent tag state and event history.
- Timestamped telemetry combining temperature, target, commanded PWM, every INA260 reading, total power, energy, and faults.
- On-Pi Data & Graphs screen, named test sessions, and downloadable CSV files.
- A nearly black, dimly branded screen after inactivity; tap once to wake. The timeout is selectable under **System**.
- Safe pump-off behavior on startup, shutdown, invalid temperature, required power-sensor failure, over-current, under-voltage, and unhandled controller failure.

`pumpCommandPercent` is the commanded PCA9685 PWM duty. It is **not measured pump RPM**. `measuredRpm` is deliberately reported as `null`; an actual tachometer or flow/RPM feedback input is required to measure speed.

## Wiring and addresses

Power down the Pi and pump supply before changing wiring. Use a common ground. Do not power the pump from the Pi.

| Device | Default connection/address |
| --- | --- |
| DHT22 data | BCM GPIO 4 / physical pin 7 (`D4`) |
| PCA9685 | I²C SDA GPIO 2 / pin 3, SCL GPIO 3 / pin 5; address `0x40` |
| INA260 primary | Same I²C bus; address `0x44`; logic VCC is 3.3 V |
| INA260 current path | Supply positive → `VIN+`; `VIN-` → pump positive. `VIN-` is not ground. |
| PN532 (default) | Same I²C bus; address `0x24`; logic power appropriate for the exact breakout (3.3 V for the common Adafruit board) |

The PN532 board's physical mode switches or jumpers **must match** `RFID_TRANSPORT`. The default is `i2c`. Other supported software modes are `spi` (default CS `D5`) and `uart` (Blinka `TX`/`RX`). Switch labels and voltage requirements vary by PN532 board, so use that board's own pinout before applying power.

The second INA260 address must also match its soldered address jumpers. Merely listing `0x45` in the environment file does not change the hardware address.

## Pi deployment

Use Raspberry Pi OS Bookworm or newer:

```bash
git pull
chmod +x scripts/install-pi.sh scripts/start-kiosk.sh scripts/hardware-check.sh
sudo ./scripts/install-pi.sh --kiosk
sudo reboot
```

The installer enables I²C, creates a virtual environment, installs the Adafruit drivers, builds the app, creates `config/project-freeze.env`, and installs the `project-freeze` system service. It also configures Chromium kiosk mode when `--kiosk` is supplied.

After reboot, open `http://localhost:3000` on the Pi or `http://PI-IP-ADDRESS:3000` from another device. Shutdown and restart controls intentionally accept only requests originating on the Pi.

Review the hardware settings before testing:

```bash
nano config/project-freeze.env
sudo systemctl restart project-freeze
```

Important settings for tonight:

```dotenv
INA260_ADDRESSES=0x44
RFID_TRANSPORT=i2c
POWER_REQUIRED_FOR_PUMP=true
POWER_MAX_CURRENT_A=8
POWER_MIN_VOLTAGE_V=1
AUTO_CONTROL_ENABLED=false
ALLOW_HARDWARE_AUTO_CONTROL=false
```

Keep automatic hardware control disabled until the sensor readings, thresholds, plumbing, and pump direction have been checked. To enable it afterward, set both automatic-control values to `true` and restart the service.

## Hardware check on the actual Pi

Run:

```bash
sudo ./scripts/hardware-check.sh
```

With the default I²C setup, `i2cdetect -y 1` should normally show:

- `24`: PN532
- `40`: PCA9685
- `44`: primary INA260
- the configured second INA260 address, if installed

The script stops the service to prevent two processes from using the bus, prints INA260 readings, asks the configured PN532 transport for its firmware, waits briefly for a tag, then restarts the service. A non-null PN532 firmware response confirms communication over the configured transport; it does not prove tag range or reliability under final mounting conditions.

Useful checks:

```bash
sudo systemctl status project-freeze --no-pager
sudo journalctl -u project-freeze -n 100 --no-pager
curl http://localhost:3000/api/health
```

## RFID workflow

1. Open **Assign RFID Tag**.
2. Place one tag on the PN532 and wait for its UID to appear.
3. Enter the food name and quantity, then choose **Assign Tag**.
4. Remove the tag from the reader.
5. Tap it once to scan the food in; remove and tap it again to scan it out.

The reader requires a no-tag cycle before the same UID can toggle again, which prevents a tag held on the reader from repeatedly switching in and out. Tag assignments and current in/out state survive restarts.

## Test data and graphs

The controller records telemetry continuously in `data/telemetry.csv`. The **Data & Graphs** screen displays recent temperature, commanded PWM, and power. **Start Test** creates an additional named session CSV; **Stop Test** closes that named session. The page can download all telemetry or the latest named session. RFID scan events have a separate CSV download on the RFID page.

All timestamps are ISO 8601 UTC timestamps so measurements can be sorted and correlated without daylight-saving ambiguity. Data under `data/` is ignored by Git and survives `git pull` and installer reruns.

## Development and automated tests

Development defaults to simulated temperature, pump, and power. Disable RFID polling on a non-Pi computer:

```bash
npm ci
npm test
RFID_TRANSPORT=disabled npm run dev
```

The automated tests cover pump safety/rate limiting and INA260 fault thresholds. They do not test electrical wiring, PN532 mode switches, sensor calibration, pump RPM, coolant flow, or the physical safe-stop path.

## Hardware verification status

This repository has been built and tested in software simulation. It has **not** been run against the user's Raspberry Pi, PN532, INA260, DHT22, PCA9685, pump driver, or pump in this development environment. Complete the on-Pi hardware check and a supervised low-risk pump test before relying on it.
