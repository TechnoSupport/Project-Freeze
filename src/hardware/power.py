import json
import os
import board
import busio
from adafruit_ina260 import INA260


def parse_addresses():
    raw = os.environ.get("INA260_ADDRESSES", "0x44")
    return [int(value.strip(), 0) for value in raw.split(",") if value.strip()]


i2c = busio.I2C(board.SCL, board.SDA)
readings = []

try:
    for address in parse_addresses():
        try:
            sensor = INA260(i2c, address=address)
            voltage_v = float(sensor.voltage)
            current_a = float(sensor.current) / 1000.0
            power_w = float(sensor.power) / 1000.0
            readings.append({
                "address": f"0x{address:02x}",
                "voltageV": round(voltage_v, 4),
                "currentA": round(current_a, 6),
                "powerW": round(power_w, 6),
                "ok": True,
            })
        except Exception as error:
            readings.append({
                "address": f"0x{address:02x}",
                "voltageV": None,
                "currentA": None,
                "powerW": None,
                "ok": False,
                "error": str(error),
            })

    print(json.dumps({"sensors": readings}))
finally:
    i2c.deinit()
