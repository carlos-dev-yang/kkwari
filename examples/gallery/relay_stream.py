"""Compatibility import for consumers using the 0.1 module name."""
if __package__:
    from .kkwari_stream import *
else:
    from kkwari_stream import *
