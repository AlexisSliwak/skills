"""One beat of Drift Studio. The caller expires the public band after each move."""
from decimal import Decimal, Inexact, localcontext


def read_band(band):
    if band is None:
        return None
    if not isinstance(band, list) or len(band) != 2 or any(type(x) not in (int, Decimal) for x in band):
        raise ValueError('Read two exact numbers. Parse JSON using parse_float=Decimal.')
    low, high = map(Decimal, band)
    if not all(x.is_finite() and -4 <= x <= 4 for x in (low, high)):
        raise ValueError('This rule covers only readings within the board.')
    return [low, high] if low <= high else []


def control(position, offset):
    if position is None:
        return {'hold': 'read-band'}
    if not position:
        return {'hold': 'correct-band'}
    if offset is None:
        return {'hold': 'verify-fan'}

    # Linear motion stays on the board iff both ends do. Intersect the
    # slider with the extremes allowed by the position and partner ranges.
    low, high = position
    with localcontext() as context:
        # Only magnitudes above one can restrict this slider. Each has a
        # leading digit and the differences also fit in one integer digit.
        context.prec = max(len(x.as_tuple().digits) for x in position)
        context.traps[Inexact] = True
        left = -4 - offset[0] - low if low < -1 else -2
        right = 4 - offset[1] - high if high > 1 else 2
    return {'range': [left, right] if left <= right else []}


def read_console(public):
    """Compute both answers using the public report alone. Write no history."""
    if not isinstance(public, dict) or set(public) - {'band', 'fan', 'title'}:
        raise ValueError('Only the public band, fan switch and agreed title may enter.')
    fan, title = public.get('fan'), public.get('title')
    if fan is not None and type(fan) is not bool:
        raise ValueError('Read the switch as on, off or unknown.')
    if title is not None and not isinstance(title, str):
        raise ValueError('Expected the agreed title or no title.')
    position = read_band(public.get('band'))
    offset = [-1, 1] if fan is False else None
    return {
        'projection': {'position': position, 'offset': offset, 'name': title},
        'answers': {'control': {**control(position, offset), 'scoreShown': False}, 'caption': title},
    }
