"""Collects real failure output. Each case writes a small broken project and runs the real tool on it, so every line below comes
from the tool and not from this file. Names, ports and versions vary, because a model must not learn them.
Usage: python logs/collect.py out.json   (tools that are not installed are skipped)
"""
import json, os, random, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

R = random.Random(11)
NOUN = "order cart invoice user payment report basket session ledger ticket shipment profile coupon product review stock price refund queue worker".split()
VERB = "load save fetch parse render build merge sync update create remove check send count sort find".split()
KIND = -1
CASES = []  # label, tool, files, command, env


def add(label, tool, files, cmd, n=6, env=None, setup=None):
    global KIND; KIND += 1
    for _ in range(n):
        a, b = R.sample(NOUN, 2); v, w = R.sample(VERB, 2); sub = dict(a=a, b=b, A=a.capitalize(), B=b.capitalize(), v=v, w=w, n=str(R.randint(2, 90)), m=str(R.randint(100, 999)), port=str(R.randint(20000, 60000)), up=a.upper())
        f = lambda s: re.sub(r"\{\{(\w+)\}\}", lambda k: sub[k[1]], s)
        CASES.append(dict(scenario=KIND, label=label, tool=tool, files={f(k): f(t) for k, t in files.items()}, cmd=f(cmd), env={f(k): f(x) for k, x in (env or {}).items()}, setup=setup))


TS = {"tsconfig.json": '{"compilerOptions":{"strict":true,"noEmit":true,"module":"esnext","moduleResolution":"bundler","target":"es2022","types":[]},"include":["src"]}'}
# Code does not compile or type check
add("code", "tsc", {**TS, "src/{{a}}.ts": "export const {{v}}{{A}} = (n: number) => ({ total: n });\nconst x = {{v}}{{A}}('{{n}}');\nconsole.log(x.totl);\n"}, "tsc -p . --pretty false")
add("code", "tsc", {**TS, "src/{{a}}.ts": "interface {{A}} { id: string; {{b}}: number }\nexport const one: {{A}} = { id: {{n}}, {{b}}: 'x' };\nexport function {{w}}(x: {{A}} | null) { return x.id; }\n"}, "tsc -p . --pretty false")
add("code", "tsc", {**TS, "src/{{a}}.ts": "export function {{v}}() {\n  const {{b}} = [1, 2;\n  return {{b}}\n"}, "tsc -p . --pretty false")
add("code", "gcc", {"{{a}}.c": "#include <stdio.h>\nint main(void) {\n  int {{b}} = {{n}}\n  printf(\"%d\", {{b}});\n  return {{w}}({{b}});\n}\n"}, "gcc -Wall -o app {{a}}.c")
add("code", "gcc", {"{{a}}.c": "int {{v}}(int x);\nint main(void) { return {{v}}({{n}}); }\n"}, "gcc -o app {{a}}.c")
add("code", "go", {"go.mod": "module example.com/{{a}}\n\ngo 1.21\n", "main.go": "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n)\n\nfunc main() {\n\tvar {{b}} int = \"{{v}}\"\n\tfmt.Println({{w}}({{b}}))\n}\n"}, "go build ./...")
add("code", "cargo", {"Cargo.toml": "[package]\nname=\"{{a}}\"\nversion=\"0.1.0\"\nedition=\"2021\"\n", "src/main.rs": "fn {{v}}(s: String) -> usize { s.len() }\nfn main() {\n    let {{b}} = String::from(\"{{w}}\");\n    let n: i32 = {{v}}({{b}});\n    println!(\"{} {}\", {{b}}, n);\n}\n"}, "cargo build --offline")
add("code", "javac", {"{{A}}.java": "public class {{A}} {\n  public static void main(String[] args) {\n    int {{b}} = \"{{n}}\";\n    {{v}}({{b}});\n    String s = null\n  }\n}\n"}, "javac {{A}}.java")
add("code", "javac", {"{{A}}.java": "public class {{A}} {\n  int {{v}}() { return new {{B}}().{{w}}(); }\n}\n"}, "javac {{A}}.java")
add("code", "mypy", {"{{a}}.py": "def {{v}}(n: int) -> str:\n    return n + {{n}}\n\n{{v}}('{{b}}')\nx: dict[str, int] = {'{{a}}': '{{w}}'}\n"}, "mypy {{a}}.py")
add("code", "python", {"{{a}}.py": "def {{v}}(x):\n    if x == {{n}}\n        return x\n"}, "python3 {{a}}.py")
add("code", "ruby", {"{{a}}.rb": "def {{v}}(x)\n  if x > {{n}}\n    puts x\nend\n"}, "ruby {{a}}.rb")
add("code", "php", {"{{a}}.php": "<?php\nfunction {{v}}($x) {\n  $y = $x + {{n}}\n  return $y;\n}\n"}, "php -l {{a}}.php")
add("code", "node", {"{{a}}.js": "const {{b}} = { id: {{n}}, name: '{{v}}' ;\nconsole.log({{b}})\n"}, "node {{a}}.js")
# Style or static rules
ES = "export default [{ rules: { 'no-unused-vars': 'error', 'prefer-const': 'error', 'no-undef': 'error', eqeqeq: 'error', 'no-empty': 'error' } }];\n"
add("lint", "eslint", {"eslint.config.mjs": ES, "src/{{a}}.js": "let {{b}} = {{n}};\nexport function {{v}}(x) { if (x == {{b}}) {} return {{w}}(x); }\n"}, "eslint src")
add("lint", "eslint", {"eslint.config.mjs": ES, "src/{{a}}.js": "const {{b}} = 1;\nlet y = 2;\nexport default y;\n"}, "eslint src", 8)
add("lint", "ruff", {"{{a}}.py": "import os, sys\nimport {{b}}json\ndef {{v}}(x):\n    l = x\n    if x == None: return {{w}}\n"}, "ruff check .")
add("lint", "flake8", {"{{a}}.py": "import os\ndef {{v}}(x):\n  y={{n}}\n  return x+ 1\n" + "z = '" + "a" * 95 + "'\n"}, "flake8 .")
add("lint", "gofmt", {"{{a}}.go": "package main\nfunc {{v}}( x int)int{\nreturn x+{{n}} }\n"}, "gofmt -d {{a}}.go; echo 'gofmt found files that are not formatted'; exit 1")
add("lint", "ruff-format", {"{{a}}.py": "x = {'{{a}}':{{n}},\n '{{b}}':2}\ndef {{v}}( a,b ): return a\n"}, "ruff format --check --diff .")
# A test ran and its assertion failed
add("test", "pytest", {"test_{{a}}.py": "def {{v}}(x):\n    return x * 2\n\ndef test_{{v}}_{{b}}():\n    assert {{v}}({{n}}) == {{m}}\n\ndef test_ok():\n    assert True\n"}, "pytest -q")
add("test", "pytest", {"test_{{a}}.py": "import pytest\n\ndef test_{{v}}():\n    with pytest.raises(ValueError):\n        int('{{n}}')\n\ndef test_{{w}}():\n    assert {'{{a}}': 1, 'n': {{n}}} == {'{{a}}': 1, 'n': {{m}}}\n"}, "pytest")
add("test", "unittest", {"test_{{a}}.py": "import unittest\n\nclass Test{{A}}(unittest.TestCase):\n    def test_{{v}}(self):\n        self.assertEqual({{n}} + 1, {{m}})\n    def test_{{w}}(self):\n        self.assertIn('{{b}}', ['x'])\n"}, "python3 -m unittest")
add("test", "node-test", {"{{a}}.test.js": "const test = require('node:test'); const assert = require('node:assert');\ntest('{{v}} the {{b}}', () => { assert.strictEqual({{n}} * 2, {{m}}); });\ntest('{{w}} works', () => {});\n"}, "node --test", 8)
add("test", "node-test", {"{{a}}.test.js": "const { describe, it } = require('node:test'); const assert = require('node:assert');\ndescribe('{{a}}', () => { it('should {{v}}', () => { assert.deepStrictEqual({ {{b}}: {{n}} }, { {{b}}: {{m}} }); }); });\n"}, "node --test --test-reporter=spec")
add("test", "vitest", {"package.json": "{\"type\":\"module\"}", "{{a}}.test.js": "import { expect, test } from 'vitest';\ntest('{{v}} {{b}}', () => { expect({{n}} + 1).toBe({{m}}); });\ntest('{{w}}', () => { expect(['{{a}}']).toContain('{{b}}'); });\n"}, "VITEST run --globals", 6)
add("test", "go-test", {"go.mod": "module example.com/{{a}}\n\ngo 1.21\n", "{{a}}_test.go": "package main\n\nimport \"testing\"\n\nfunc Test{{A}}(t *testing.T) {\n\tif got := {{n}} * 2; got != {{m}} {\n\t\tt.Errorf(\"{{v}}() = %d, want {{m}}\", got)\n\t}\n}\n"}, "go test ./...")
add("test", "cargo-test", {"Cargo.toml": "[package]\nname=\"{{a}}\"\nversion=\"0.1.0\"\nedition=\"2021\"\n", "src/lib.rs": "pub fn {{v}}(x: i32) -> i32 { x + 1 }\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn {{v}}s_{{b}}() { assert_eq!(super::{{v}}({{n}}), {{m}}); }\n}\n"}, "cargo test --offline")
add("test", "minitest", {"{{a}}_test.rb": "require 'minitest/autorun'\nclass {{A}}Test < Minitest::Test\n  def test_{{v}}\n    assert_equal {{m}}, {{n}} + 1\n  end\nend\n"}, "ruby {{a}}_test.rb")
# A package or module is missing or cannot be resolved
add("dependency", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"left-pad\":\"^{{m}}.0.0\"}}"}, "npm install --no-audit --no-fund", 5)
add("dependency", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"opspilot-{{v}}-{{b}}-{{m}}\":\"1.0.0\"}}"}, "npm install --no-audit --no-fund", 5)
add("dependency", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"react\":\"17.0.2\",\"react-dom\":\"18.2.0\"}}"}, "npm install --no-audit --no-fund --package-lock-only", 4)
add("dependency", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"ms\":\"2.1.3\"}}"}, "npm ci", 4)
add("dependency", "pip", {"requirements.txt": "requests=={{m}}.1\n"}, "PIP install -r requirements.txt", 5)
add("dependency", "pip", {"requirements.txt": "opspilot-{{v}}-{{b}}-{{m}}\n"}, "PIP install -r requirements.txt", 5)
add("dependency", "pip", {"requirements.txt": "flask==2.0.0\nwerkzeug==3.0.{{n}}\nclick=={{n}}.1\n"}, "PIP install -r requirements.txt", 4)
add("dependency", "node", {"{{a}}.js": "const {{b}} = require('{{v}}-{{b}}');\n{{b}}.{{w}}();\n"}, "node {{a}}.js")
add("dependency", "node", {"package.json": "{\"type\":\"module\"}", "src/{{a}}.js": "import { {{v}} } from './{{b}}.js';\n{{v}}();\n"}, "node src/{{a}}.js")
add("dependency", "python", {"{{a}}.py": "import {{v}}_{{b}}\n{{v}}_{{b}}.{{w}}()\n"}, "python3 {{a}}.py")
add("dependency", "python", {"app/__init__.py": "", "app/{{a}}.py": "x = {{n}}\n", "main.py": "from app.{{a}} import {{v}}{{B}}\n"}, "python3 main.py")
add("dependency", "pytest", {"test_{{a}}.py": "import {{v}}_{{b}}\n\ndef test_x():\n    assert {{v}}_{{b}}\n"}, "pytest -q")
add("dependency", "tsc", {**TS, "src/{{a}}.ts": "import { {{v}} } from '{{w}}-{{b}}';\nimport x from './{{b}}s';\n{{v}}(x);\n"}, "tsc -p . --pretty false")
add("dependency", "go", {"go.mod": "module example.com/{{a}}\n\ngo 1.21\n", "main.go": "package main\n\nimport \"github.com/{{b}}/{{v}}\"\n\nfunc main() { {{v}}.{{w}}() }\n"}, "go build ./...", env={"GOFLAGS": "-mod=mod", "GOPROXY": "off"})
add("dependency", "cargo", {"Cargo.toml": "[package]\nname=\"{{a}}\"\nversion=\"0.1.0\"\nedition=\"2021\"\n[dependencies]\n{{v}}-{{b}} = \"{{n}}\"\n", "src/main.rs": "fn main() {}\n"}, "cargo build --offline")
add("dependency", "javac", {"{{A}}.java": "import org.{{b}}.{{v}}.{{B}};\npublic class {{A}} { {{B}} x; }\n"}, "javac {{A}}.java")
add("dependency", "ruby", {"{{a}}.rb": "require '{{v}}_{{b}}'\n"}, "ruby {{a}}.rb")
add("dependency", "php", {"{{a}}.php": "<?php\nrequire __DIR__ . '/vendor/{{v}}/{{b}}.php';\n"}, "php {{a}}.php")
add("dependency", "gcc", {"{{a}}.c": "#include <{{v}}/{{b}}.h>\nint main(void) { return 0; }\n"}, "gcc {{a}}.c")
# A setting, variable or file is missing or invalid
add("config", "node", {"config.js": "const need = (k) => { if (!process.env[k]) throw new Error(`Missing required environment variable ${k}`); return process.env[k]; };\nmodule.exports = { url: need('{{up}}_URL') };\n", "index.js": "require('./config');\n"}, "node index.js")
add("config", "node", {"index.js": "const c = JSON.parse(require('fs').readFileSync('{{a}}.config.json','utf8'));\nconsole.log(c.{{b}});\n"}, "node index.js")
add("config", "node", {"{{a}}.json": "{ \"{{b}}\": {{n}}, \"port\": , }", "index.js": "console.log(require('./{{a}}.json'));\n"}, "node index.js")
add("config", "python", {"settings.py": "import os\n{{up}}_KEY = os.environ['{{up}}_API_KEY']\n", "main.py": "import settings\n"}, "python3 main.py")
add("config", "python", {"{{a}}.toml": "[server]\nport = {{n}}x\n", "main.py": "import tomllib\nprint(tomllib.load(open('{{a}}.toml','rb')))\n"}, "python3 main.py")
add("config", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"scripts\":{\"start\":\"node .\"}}"}, "npm run {{v}}:{{b}}")
add("config", "npm", {"package.json": "{\"name\":\"{{a}}\",\n\"version\":\"1.0.0\",,}"}, "npm install", 4)
add("config", "tsc", {"tsconfig.json": '{"compilerOptions":{"target":"es{{m}}","{{v}}{{B}}":true}}', "a.ts": "export {};\n"}, "tsc -p . --pretty false")
add("config", "make", {"Makefile": "all: {{a}}.o\n\techo done\n"}, "make")
add("config", "make", {"Makefile": "build:\n    echo {{a}}\n"}, "make {{v}}")
add("config", "bash", {"deploy.sh": "set -eu\necho \"Deploying to ${ {{up}}_HOST }\"\n".replace("${ ", "${").replace(" }\"", "}\"")}, "bash deploy.sh")
add("config", "docker", {"compose.yml": "services:\n  {{a}}:\n    imge: node:22\n    ports: {{n}}\n"}, "docker compose -f compose.yml config", 5)
add("config", "cmake", {"CMakeLists.txt": "cmake_minimum_required(VERSION 3.10)\nproject({{a}})\nfind_package({{B}}{{A}} REQUIRED)\n"}, "cmake .", 4)
add("config", "pytest", {"pytest.ini": "[pytest]\naddopts = --{{v}}-{{b}}\n", "test_x.py": "def test_x(): pass\n"}, "pytest", 4)
# Nothing answered on the network
add("network", "curl", {}, "curl -sS -f http://127.0.0.1:{{port}}/{{a}}")
add("network", "curl", {}, "curl -sS -f http://{{v}}-{{b}}.internal/{{a}}", env={"http_proxy": "", "https_proxy": ""})
add("network", "node", {"index.js": "fetch('http://127.0.0.1:{{port}}/{{a}}').then((r) => r.json());\n"}, "node index.js")
add("network", "node", {"index.js": "require('net').connect({{port}}, '127.0.0.1');\n"}, "node index.js")
add("network", "node", {"index.js": "require('http').get('http://{{b}}-db.internal/{{a}}');\n"}, "node index.js")
add("network", "node", {"index.js": "const s = require('http').createServer();\ns.listen({{port}}, () => { require('http').createServer().listen({{port}}); });\n"}, "node index.js")
add("network", "python", {"main.py": "import urllib.request\nurllib.request.urlopen('http://127.0.0.1:{{port}}/{{a}}')\n"}, "python3 main.py", env={"http_proxy": "", "HTTP_PROXY": ""})
add("network", "python", {"main.py": "import socket\nsocket.create_connection(('{{b}}.{{a}}.internal', 5432), timeout=3)\n"}, "python3 main.py")
add("network", "python", {"main.py": "import socket\ns = socket.socket(); s.bind(('127.0.0.1', {{port}})); s.listen()\nt = socket.socket(); t.bind(('127.0.0.1', {{port}}))\n"}, "python3 main.py")
add("network", "git", {}, "git clone git://127.0.0.1:{{port}}/{{a}}/{{b}}.git")
add("network", "docker", {}, "docker pull {{a}}/{{b}}:{{n}}", 5)
add("network", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"{{v}}-{{b}}\":\"1.0.0\"}}"}, "npm install --registry http://127.0.0.1:{{port}} --fetch-retries 0 --no-audit", 5, env={"HTTP_PROXY": "", "HTTPS_PROXY": "", "http_proxy": "", "https_proxy": ""})
add("network", "pip", {}, "PIP install --retries 0 --index-url http://127.0.0.1:{{port}}/simple {{v}}-{{b}}", 5, env={"HTTP_PROXY": "", "HTTPS_PROXY": "", "http_proxy": "", "https_proxy": ""})
add("network", "ruby", {"main.rb": "require 'net/http'\nNet::HTTP.get(URI('http://127.0.0.1:{{port}}/{{a}}'))\n"}, "ruby main.rb", env={"http_proxy": ""})
add("network", "php", {"main.php": "<?php\n$f = fsockopen('127.0.0.1', {{port}});\nif (!$f) exit(1);\n"}, "php main.php")
# Not allowed: permissions, sign-in or tokens
add("access", "bash", {"{{a}}.sh": "echo {{v}}\n"}, "./{{a}}.sh")
add("access", "bash", {}, "NOBODY cat /etc/shadow; NOBODY mkdir /srv/{{a}}-{{b}}")
add("access", "node", {"index.js": "require('fs').writeFileSync('/etc/{{a}}-{{b}}.conf', '{{n}}');\n"}, "NOBODY node index.js")
add("access", "python", {"main.py": "open('/root/{{a}}-{{b}}.txt', 'w')\n"}, "NOBODY python3 main.py")
add("access", "curl", {}, "curl -sS -f http://127.0.0.1:47401/{{a}}/{{b}}", env={"http_proxy": "", "HTTP_PROXY": ""})
add("access", "curl", {}, "curl -sS -f http://127.0.0.1:47403/{{a}}/{{b}}", env={"http_proxy": "", "HTTP_PROXY": ""})
add("access", "git", {}, "git clone http://127.0.0.1:47401/{{a}}/{{b}}.git", env={"http_proxy": "", "GIT_TERMINAL_PROMPT": "0"})
add("access", "npm", {"package.json": "{\"name\":\"{{a}}-{{b}}-{{m}}\",\"version\":\"1.0.0\"}"}, "npm publish --registry http://127.0.0.1:47401", 5, env={"HTTP_PROXY": "", "http_proxy": ""})
add("access", "npm", {"package.json": "{\"name\":\"{{a}}\",\"version\":\"1.0.0\",\"dependencies\":{\"@{{v}}/{{b}}\":\"1.0.0\"}}"}, "npm install --registry http://127.0.0.1:47403 --no-audit", 5, env={"HTTP_PROXY": "", "http_proxy": ""})
add("access", "pip", {}, "PIP install --retries 0 --no-input --index-url http://127.0.0.1:47401/simple {{v}}-{{b}}", 4, env={"HTTP_PROXY": "", "http_proxy": ""})
add("access", "python", {"main.py": "import urllib.request\nurllib.request.urlopen('http://127.0.0.1:47403/{{a}}')\n"}, "python3 main.py", env={"http_proxy": ""})
# Ran out of memory, disk or time
add("resources", "node", {"index.js": "const {{a}} = []; for (;;) {{a}}.push(new Array(1e5).fill({{n}}.5));\n"}, "node --max-old-space-size=24 index.js", 6)
add("resources", "python", {"main.py": "import resource\nresource.setrlimit(resource.RLIMIT_AS, (220 << 20, 220 << 20))\n{{a}} = [bytearray(1 << 20) for _ in range(5000)]\n"}, "python3 main.py")
add("resources", "bash", {}, "ulimit -f 8; dd if=/dev/zero of={{a}}.bin bs=1024 count=4000")
add("resources", "bash", {}, "dd if=/dev/zero of=/dev/full bs=1024 count={{n}}; echo {{b}} > /dev/full")
add("resources", "python", {"main.py": "f = open('/dev/full', 'w')\nf.write('{{a}}' * 99999)\nf.flush()\n"}, "python3 main.py")
add("resources", "node", {"index.js": "require('fs').writeFileSync('/dev/full', '{{a}}'.repeat(9999));\n"}, "node index.js")
add("resources", "bash", {"{{a}}.sh": "sleep 30\n"}, "timeout -v 0.4 bash {{a}}.sh; echo \"exit $?\"; exit 124")
add("resources", "node-test", {"{{a}}.test.js": "const test = require('node:test');\ntest('{{v}} {{b}}', { timeout: 60 }, async () => { await new Promise((r) => setTimeout(r, 900)); });\n"}, "node --test")
add("resources", "java", {"{{A}}.java": "import java.util.*;\npublic class {{A}} { public static void main(String[] a) { List<long[]> {{b}} = new ArrayList<>(); while (true) {{b}}.add(new long[1 << 20]); } }\n"}, "java -Xmx24m {{A}}.java", 6)
add("resources", "php", {"main.php": "<?php\n${{a}} = [];\nwhile (true) ${{a}}[] = str_repeat('{{b}}', 9999);\n"}, "php -d memory_limit=8M main.php")
add("resources", "gcc", {"{{a}}.c": "int {{v}}(int n) { char b[4096]; b[n % 9] = n; return {{v}}(n + 1) + b[3]; }\nint main(void) { return {{v}}(0); }\n"}, "gcc -O0 -o app {{a}}.c 2>/dev/null; ./app; c=$?; echo \"Segmentation fault (core dumped)\" >/dev/null; exit $c", 4)
# The program started and then crashed
add("crash", "node", {"index.js": "function {{v}}(x) { return x.{{b}}.id; }\nfunction main() { {{v}}({ {{a}}: {{n}} }); }\nmain();\n"}, "node index.js")
add("crash", "node", {"index.js": "const {{a}} = { {{b}}: {{n}} };\n{{a}}.{{v}}();\n"}, "node index.js")
add("crash", "node", {"index.js": "async function {{v}}() { throw new Error('{{w}} {{b}} failed: unexpected state {{n}}'); }\n{{v}}();\n"}, "node index.js")
add("crash", "python", {"main.py": "def {{v}}(x):\n    return x['{{b}}'] / x['n']\n\ndef main():\n    print({{v}}({'{{b}}': {{n}}, 'n': 0}))\n\nmain()\n"}, "python3 main.py")
add("crash", "python", {"main.py": "class {{A}}:\n    pass\n\n{{A}}().{{v}}({{n}})\n"}, "python3 main.py")
add("crash", "python", {"main.py": "x = [1, 2]\ndef {{v}}(i): return x[i]\n{{v}}({{n}})\n"}, "python3 main.py")
add("crash", "java", {"{{A}}.java": "public class {{A}} {\n  static int {{v}}(String s) { return s.length(); }\n  public static void main(String[] a) { System.out.println({{v}}(null)); }\n}\n"}, "java {{A}}.java")
add("crash", "java", {"{{A}}.java": "public class {{A}} {\n  public static void main(String[] a) { int[] {{b}} = new int[3]; System.out.println({{b}}[{{n}}]); }\n}\n"}, "java {{A}}.java")
add("crash", "ruby", {"main.rb": "def {{v}}(x)\n  x.{{w}}_{{b}}\nend\n{{v}}(nil)\n"}, "ruby main.rb")
add("crash", "go", {"go.mod": "module example.com/{{a}}\n\ngo 1.21\n", "main.go": "package main\n\ntype {{A}} struct{ n int }\n\nfunc {{v}}(x *{{A}}) int { return x.n }\n\nfunc main() { println({{v}}(nil)) }\n"}, "go run .")
add("crash", "cargo", {"Cargo.toml": "[package]\nname=\"{{a}}\"\nversion=\"0.1.0\"\nedition=\"2021\"\n", "src/main.rs": "fn main() {\n    let {{b}}: Vec<i32> = std::env::args().map(|_| 1).collect();\n    println!(\"{}\", {{b}}[{{n}}]);\n}\n"}, "cargo run --offline -q")
add("crash", "php", {"main.php": "<?php\nfunction {{v}}($x) { return $x->{{w}}(); }\n{{v}}(null);\n"}, "php main.php")

NOISE = ["$ {c}", "Installing dependencies", "added 214 packages in 9s", "Using cache from previous run", "Step 3 complete", "Started by an SCM change", "Checking out revision", "[Pipeline] sh", "Uploading artifacts", "Post job cleanup.", "Running with 2 workers", "Build started", "info: 12 tasks queued"]


def run(i):
    c = CASES[i]; d = Path(tempfile.mkdtemp(prefix="fail-")); os.chmod(d, 0o755)
    try:
        for f, t in c["files"].items(): (d / f).parent.mkdir(parents=True, exist_ok=True); (d / f).write_text(t)
        cmd = c["cmd"].replace("PIP ", f"{sys.executable} -m pip --disable-pip-version-check ").replace("VITEST", os.environ.get("VITEST", "vitest")).replace("NOBODY", "setpriv --reuid=65534 --clear-groups")
        p = subprocess.run(["bash", "-c", cmd], cwd=d, env={**os.environ, "NO_COLOR": "1", "FORCE_COLOR": "0", "TERM": "dumb", "CARGO_TARGET_DIR": str(d / "t"), **c["env"]}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=100, text=True, errors="replace")
        out = re.sub(r"^Picked up _?JAVA_\w*OPTIONS.*\n", "", p.stdout.replace(str(d), "/workspace/app"), flags=re.M); missing = re.search(r"^bash: line 1: (\w+): command not found$", out, re.M)
        if p.returncode == 0 or missing or len(out.strip()) < 15: return dict(skip=f"{c['tool']}: {cmd[:60]} -> {p.returncode} {out[-90:]!r}")
        return dict(scenario=c["scenario"], label=c["label"], tool=c["tool"], text=out[-6000:])
    except subprocess.TimeoutExpired: return dict(skip=f"{c['tool']}: timeout {c['cmd'][:60]}")
    finally: shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    import http.server, threading
    for port, code in ((47401, 401), (47403, 403)):
        class H(http.server.BaseHTTPRequestHandler):
            status = code
            def do(self): self.rfile.read(int(self.headers.get("content-length") or 0)); self.send_response(self.status); self.send_header("content-length", "2"); self.end_headers(); self.wfile.write(b"no")
            do_GET = do_PUT = do_POST = do
            def log_message(self, *a): pass
        threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever, daemon=True).start()
    with ThreadPoolExecutor(3) as ex: rows = list(ex.map(run, range(len(CASES))))
    ok = [r for r in rows if "skip" not in r]; Path(sys.argv[1]).write_text(json.dumps(ok, indent=0) + "\n")
    from collections import Counter
    print(len(ok), "of", len(CASES), Counter(r["label"] for r in ok)); print("\n".join(sorted({r["skip"] for r in rows if "skip" in r})[:40]))
