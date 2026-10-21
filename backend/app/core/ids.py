"""
Ids de mensaje ordenables en el tiempo.

El historial ordena por (created_at, id) y created_at tiene resolucion de segundos, asi que dos
mensajes del mismo segundo (p. ej. un mensaje y la marca de cambio de estado que le sigue) se
ordenaban por un uuid4 aleatorio. Con un id que crece con el tiempo el desempate respeta el orden
real de insercion.

Formato UUID version 7 (48 bits de milisegundos + aleatorio): sigue siendo un uuid valido, asi que
nada que lo trate como texto opaco cambia. Dentro del proceso es estrictamente creciente.
"""
import time
import uuid

_last_ms = 0


def new_message_id() -> str:
    global _last_ms
    now_ms = int(time.time() * 1000)
    _last_ms = now_ms if now_ms > _last_ms else _last_ms + 1
    rand = uuid.uuid4().int
    value = (
        ((_last_ms & ((1 << 48) - 1)) << 80)
        | (0x7 << 76)
        | (((rand >> 64) & 0xFFF) << 64)
        | (0b10 << 62)
        | (rand & ((1 << 62) - 1))
    )
    return str(uuid.UUID(int=value))
