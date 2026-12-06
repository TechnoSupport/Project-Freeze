import json
import os
import sys
import time
import board
import busio


transport = os.environ.get("RFID_TRANSPORT", "i2c").strip().lower()
timeout_seconds = float(sys.argv[1]) if len(sys.argv) > 1 else 0.8
pn532 = None
bus = None

try:
    if transport == "i2c":
        from adafruit_pn532.i2c import PN532_I2C
        bus = busio.I2C(board.SCL, board.SDA)
        pn532 = PN532_I2C(bus, debug=False)
    elif transport == "spi":
        import digitalio
        from adafruit_pn532.spi import PN532_SPI
        bus = busio.SPI(board.SCK, board.MOSI, board.MISO)
        cs_pin = getattr(board, os.environ.get("PN532_CS_PIN", "D5"))
        cs = digitalio.DigitalInOut(cs_pin)
        pn532 = PN532_SPI(bus, cs, debug=False)
    elif transport == "uart":
        from adafruit_pn532.uart import PN532_UART
        tx_pin = getattr(board, os.environ.get("PN532_TX_PIN", "TX"))
        rx_pin = getattr(board, os.environ.get("PN532_RX_PIN", "RX"))
        bus = busio.UART(tx_pin, rx_pin, baudrate=115200, timeout=0.1)
        pn532 = PN532_UART(bus, debug=False)
    else:
        raise RuntimeError(f"Unsupported RFID_TRANSPORT: {transport}")

    firmware = pn532.firmware_version
    pn532.SAM_configuration()
    deadline = time.monotonic() + timeout_seconds
    uid = None
    while time.monotonic() < deadline and uid is None:
        uid = pn532.read_passive_target(timeout=0.1)

    print(json.dumps({
        "transport": transport,
        "firmware": ".".join(str(value) for value in firmware),
        "uid": uid.hex().upper() if uid is not None else None,
    }))
finally:
    if bus is not None and hasattr(bus, "deinit"):
        bus.deinit()
