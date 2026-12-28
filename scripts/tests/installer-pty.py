#!/usr/bin/env python3
"""Runs a program in a pseudo terminal, presses keys and checks what it shows. For installer.test.sh; standard library only.

usage: installer-pty.py EXPECTED_EXIT [step...] -- program [argument...]
steps: see:TEXT  the text must appear (after the last key) within a minute
       not:TEXT  the text must not have appeared since the last key
       key:NAME  up, down, enter, esc or interrupt
       type:TEXT types the text
       close:    closes the terminal window; the program must end by itself, with any exit code
"""
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time

KEYS = {'up': b'\x1b[A', 'down': b'\x1b[B', 'enter': b'\r', 'esc': b'\x1b', 'interrupt': b'\x03'}
split = sys.argv.index('--')
expected, steps, command = int(sys.argv[1]), sys.argv[2:split], sys.argv[split + 1:]

pid, fd = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', 30, 90, 0, 0))
raw = b''


def read(seconds):
    global raw
    if select.select([fd], [], [], seconds)[0]:
        try:
            data = os.read(fd, 65536)
        except OSError:
            return False
        raw += data
        return data != b''
    return True


def text():
    shown = re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', '', raw.decode('utf-8', 'replace'))
    return re.sub(r'\s+', ' ', shown)


def fail(why):
    print(f'      {why}\n      shown since the last key: {text()[-1500:]}')
    os.kill(pid, signal.SIGTERM)
    sys.exit(1)


for step in steps:
    kind, value = step.split(':', 1)
    if kind == 'see':
        end = time.time() + 60
        while value not in text():
            if time.time() > end or not read(0.2):
                if value not in text():
                    fail(f'expected on the screen: {value}')
        # A moment more, until the screen is complete. Not until it is quiet: the progress screen never is.
        end = time.time() + 0.5
        while time.time() < end and read(0.1):
            pass
    elif kind == 'not':
        if value in text():
            fail(f'must not be on the screen: {value}')
    elif kind == 'close':
        os.close(fd)
        end = time.time() + 30
        while time.time() < end:
            if os.waitpid(pid, os.WNOHANG)[0]:
                sys.exit(0)
            time.sleep(0.1)
        print('      the program went on without a terminal')
        os.kill(pid, signal.SIGKILL)
        sys.exit(1)
    else:
        raw = b''
        os.write(fd, KEYS[value] if kind == 'key' else value.encode())

end = time.time() + 60
while time.time() < end:
    done, status = os.waitpid(pid, os.WNOHANG)
    if done:
        code = os.waitstatus_to_exitcode(status)
        if code != expected:
            fail_text = f'exit {code} instead of {expected}'
            print(f'      {fail_text}\n      {text()[-1500:]}')
            sys.exit(1)
        sys.exit(0)
    read(0.1)
fail('the program did not end')
