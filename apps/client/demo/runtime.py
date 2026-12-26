# Исполнение ячеек демо внутри Pyodide. emit(json) отправляет вывод в формате nbformat.

import base64
import io
import json
import linecache
import shlex
import sys
import traceback
import types
import warnings

from demo_host import emit, load_imports
from pyodide.code import eval_code_async

namespace = {"__name__": "__main__", "__builtins__": __builtins__}


def flush():
    sys.stdout.flush()
    sys.stderr.flush()


def bundle(value):
    data = {"text/plain": repr(value)}
    for mime, name in (
        ("text/html", "_repr_html_"),
        ("image/svg+xml", "_repr_svg_"),
        ("image/png", "_repr_png_"),
    ):
        method = getattr(value, name, None)
        content = method() if callable(method) and not isinstance(value, type) else None
        if content is not None:
            data[mime] = (
                base64.b64encode(content).decode() if isinstance(content, bytes) else content
            )
    return data


def display(*values, **_):
    for value in values:
        flush()
        emit(json.dumps({"output_type": "display_data", "data": bundle(value), "metadata": {}}))


class HTML:
    def __init__(self, data):
        self.data = data

    def _repr_html_(self):
        return self.data


class SVG(HTML):
    _repr_html_ = None

    def _repr_svg_(self):
        return self.data


# настоящий IPython ради display, HTML и SVG не грузим
ipython = types.ModuleType("IPython")
# matplotlib и pandas так проверяют, что работают вне оболочки IPython
ipython.get_ipython = lambda: None
ipython.version_info = (9, 0, 0)
ipython.display = types.ModuleType("IPython.display")
for item in (display, HTML, SVG):
    setattr(ipython.display, item.__name__, item)
sys.modules["IPython"] = ipython
sys.modules["IPython.display"] = ipython.display
namespace["display"] = display


async def pip_install(arguments, part=None):
    """!pip install и %pip install: ставит пакеты через micropip, затем грузит импорты части part."""
    packages = []
    for argument in shlex.split(arguments, comments=True):
        if not argument.startswith("-"):
            packages.append(argument)
        elif argument not in ("-q", "--quiet", "-U", "--upgrade", "--user", "--no-cache-dir"):
            raise ValueError(f"pip в демо не поддерживает параметр {argument}")
    if not packages:
        raise ValueError("Укажите пакет: !pip install <имя>")
    import micropip  # загружает python.worker.ts, когда в ячейке есть pip install

    await micropip.install(packages)
    print("Successfully installed", *packages)
    if part:
        await load_imports(part)


namespace["pip_install"] = pip_install


# plt.show() ничего не делает: графики показывает show_figures после ячейки
warnings.filterwarnings("ignore", message="FigureCanvasAgg is non-interactive")


def show_figures():
    """Незакрытые графики matplotlib, как в Jupyter, показываются после ячейки."""
    pyplot = sys.modules.get("matplotlib.pyplot")
    if not pyplot:
        return
    for number in pyplot.get_fignums():
        buffer = io.BytesIO()
        with warnings.catch_warnings():
            # внутренние предупреждения matplotlib не относятся к коду ячейки
            warnings.simplefilter("ignore")
            pyplot.figure(number).savefig(buffer, format="png")
        data = {"image/png": base64.b64encode(buffer.getvalue()).decode()}
        emit(json.dumps({"output_type": "display_data", "data": data, "metadata": {}}))
    pyplot.close("all")


async def run_cell(source, count):
    filename = f"Cell In[{count}]"
    try:
        value = await eval_code_async(source, namespace, filename=filename)
        flush()
        show_figures()
        if value is not None:
            result = {"output_type": "execute_result", "data": bundle(value)}
            emit(json.dumps({**result, "metadata": {}, "execution_count": count}))
    except BaseException as error:
        flush()
        linecache.cache[filename] = (len(source), None, source.splitlines(True), filename)
        frame = error.__traceback__
        while frame and frame.tb_frame.f_code.co_filename != filename:
            frame = frame.tb_next
        lines = "".join(traceback.format_exception(type(error), error, frame)).splitlines()
        name = type(error).__name__
        emit(
            json.dumps(
                {"output_type": "error", "ename": name, "evalue": str(error), "traceback": lines}
            )
        )
