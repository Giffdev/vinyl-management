from app.services.tracklist_text import lists_tracks, tracklist_titles

_TITLES = [
    "paper lanterns",
    "midnight harbor",
    "glass orchard",
    "copper weather",
    "slow satellite",
    "northern static",
]


def test_tracklist_titles_skip_headings_notes_short_titles_and_the_title_track():
    details = {
        "title": "Glass Orchard",
        "tracklist": [
            {"position": "", "type_": "heading", "title": "Side One"},
            {"position": "A1", "type_": "track", "title": "Paper Lanterns (Radio Edit)"},
            {"position": "A2", "type_": "track", "title": "Glass Orchard"},
            {"position": "A3", "type_": "track", "title": "Fog"},
            {"position": "B1", "type_": "track", "title": "Café & Copper Weather"},
            {"position": "B2", "type_": "track", "title": "Paper Lanterns [Demo]"},
        ],
    }
    assert tracklist_titles(details) == ["paper lanterns", "cafe and copper weather"]
    assert tracklist_titles({}) == []


def test_lists_tracks_wants_most_titles_close_together():
    back = (
        "SIDE A 1. Paper Lanterns 3:12 2. Midnight Harb0r 4:01 3. Glass Orchard 2:58 "
        "SIDE B 4. Copper Weather 5. Slow Satelite 6. Northern Static (P) 2026 Demo Records"
    )
    assert lists_tracks(back, _TITLES)
    assert not lists_tracks("Paper Lanterns, Midnight Harbor and more", _TITLES)
    longer = [*_TITLES, "violet engine", "hollow river"]
    assert not lists_tracks("Paper Lanterns Midnight Harbor Glass Orchard", longer)
    # A lyric sheet prints every title, each followed by its verses.
    verse = " ".join(["we drove all night along the river"] * 10)
    assert not lists_tracks(" ".join(f"{t} {verse}" for t in _TITLES), _TITLES)
    assert not lists_tracks(back, [])
