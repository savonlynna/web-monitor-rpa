"""Render the n8n notification body through changedetection.io's own sandboxed
Jinja environment and check the result is valid JSON, even for nasty diffs."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# Load only changedetectionio.jinja2_custom (jinja2 + loguru), without running the
# app package's __init__, which imports the whole server.
import types  # noqa: E402

if "changedetectionio" not in sys.modules:
    pkg = types.ModuleType("changedetectionio")
    pkg.__path__ = [str(ROOT / "changedetectionio")]
    sys.modules["changedetectionio"] = pkg

from changedetectionio.jinja2_custom import safe_jinja  # noqa: E402

TEMPLATE = (ROOT / "n8n-workflows" / "changedetection-notification-body.jinja").read_text(encoding="utf8")


class Lazy:
    """changedetection passes diff tokens as lazy objects, not strings."""

    def __init__(self, text):
        self.text = text

    def __str__(self):
        return self.text

    def __call__(self, *a, **k):
        return self.text


def render(**overrides):
    args = dict(
        watch_uuid="0f9c2d84-1b8e-4d39-9b5f-5b8a3e1f2c11",
        watch_title='Acme "Pro" Desk <b>',
        watch_url="https://shop.example.com/desk?id=1&ref=a",
        watch_tag="acme",
        diff_removed_clean=Lazy("Price: $499.00\nShips in 3 days"),
        diff_added_clean=Lazy('Price: $449.00 \\ "sale" </script>\nShips today\t✓'),
        llm_summary="",
        diff_url="https://cd.example.com/diff/0f9c",
    )
    args.update(overrides)
    # changedetection renders filter-using templates in a child process, which calls
    # render_here() with the same sandboxed environment; call it directly here.
    assert safe_jinja.needs_process(TEMPLATE)
    return safe_jinja.render_here(TEMPLATE, args)


def test_renders_valid_json_with_quotes_newlines_and_markup():
    data = json.loads(render())
    assert data["source"] == "changedetection"
    assert data["title"] == 'Acme "Pro" Desk <b>'
    assert data["removed"] == "Price: $499.00\nShips in 3 days"
    assert data["added"].startswith('Price: $449.00 \\ "sale" </script>')
    assert data["url"].endswith("&ref=a")


def test_empty_and_none_tokens_still_parse():
    data = json.loads(render(llm_summary=None, diff_removed_clean=Lazy(""), watch_tag=""))
    assert data["removed"] == ""
    assert data["llm_summary"] == "None"  # |string of None; n8n treats it as text


def test_template_fits_changedetection_body_limit():
    assert len(TEMPLATE) < 5000
