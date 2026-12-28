from playwright.sync_api import sync_playwright, expect
from helpers import login, open_graph, graph, root, origin, node_id
import uuid
import json

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    owner = login(browser, "owner")
    editor = login(browser, "editor")
    open_graph(owner, "Граф для проверки")
    open_graph(editor, "Граф для проверки", False)
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible()

    viewer = login(browser, "viewer")
    batches = []
    def record(ws):
        def receive(frame):
            message = json.loads(frame)
            if message.get("type") == "cursors":
                batches.append(message)
        ws.on("framereceived", receive)
    viewer.on("websocket", record)
    open_graph(viewer, "Граф для проверки", False)
    expect(owner.get_by_label("Участники графа (3)")).to_be_visible()
    owner.get_by_test_id("rf__node-" + node_id).hover()
    pointer = viewer.locator('[class*="_cursor_"]').filter(has_text="Владелец")
    expect(pointer).to_be_visible()
    assert any(item["position"] for batch in batches for item in batch["items"])
    owner.mouse.move(1, 1)
    expect(pointer).to_have_count(0)
    viewer.context.close()
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible()
    print("PASS batched cursor and leave", flush=True)

    def op(**fields):
        res = owner.request.post(
            root + graph + "/live-operations",
            headers=origin,
            data={"id": str(uuid.uuid4()), **fields},
        )
        assert res.ok, res.text()
        return res.json()

    def node(q, i):
        return q.get_by_test_id("rf__node-" + i)

    initial = node(editor, node_id).evaluate("n=>n.style.transform")
    with owner.expect_response(
        lambda r: "live-operations" in r.url and r.request.method == "POST",
        timeout=8000,
    ) as response:
        owner.get_by_label("Рассчитать раскладку", exact=True).click()
    assert response.value.ok
    editor.wait_for_function(
        "old=>document.querySelector('[data-id=test-product]').style.transform!==old",
        arg=initial,
        timeout=6000,
    )
    assert node(owner, node_id).evaluate("n=>n.style.transform") == node(
        editor, node_id
    ).evaluate("n=>n.style.transform")
    print("PASS layout", flush=True)
    t = str(uuid.uuid4())
    created = op(id=t, type="transformation", position={"x": 120, "y": 550})
    tech = "Технология QA"
    op(
        kind="fill_card",
        baseVersion=created["version"],
        nodeId=t,
        expectedLabel=created["node"]["data"]["label"],
        card={
            "technology_name": tech,
            "technology_short_description": "Контрольное описание QA",
        },
        cardKind="transformation",
        label=tech,
    )
    expect(node(editor, t)).to_contain_text(tech)
    editor.get_by_label("Материальный баланс: расчёты графа").click(timeout=5000)
    empty = editor.get_by_text("Расчётов материального баланса на этом графе пока нет.")
    expect(empty).to_be_visible()

    def save(calcs):
        res = owner.request.put(
            root + graph + "/material-balances/" + t,
            headers=origin,
            data={"calcs": calcs},
        )
        assert res.ok, res.text()

    save(
        [
            dict(
                record=dict(
                    id=101,
                    transformation=tech,
                    refs=[],
                    flows=[],
                    targets=[],
                    createdAt="2026-01-01T00:00:00Z",
                    model="QA model",
                ),
                nodeIds={},
                addedAt="2026-01-01T00:00:00Z",
            )
        ]
    )
    expect(editor.get_by_label("Показать «Технология QA» на графе")).to_be_visible(
        timeout=9000
    )
    save([])
    expect(empty).to_be_visible(timeout=9000)
    print("PASS balance", flush=True)
    editor.get_by_label("Материальный баланс: расчёты графа").click()
    editor.get_by_label("Вписать граф в экран", exact=True).first.click()
    editor.wait_for_timeout(700)
    node(editor, t).click(timeout=5000)
    editor.get_by_text("Технологическое описание", exact=True).first.click(timeout=5000)
    expect(editor.get_by_text("Контрольное описание QA", exact=True)).to_be_visible()
    print("PASS technology", flush=True)
    focus = lambda p: p.get_by_role("button", name="Фокус", exact=True)
    focus(editor).click(timeout=5000)
    expect(focus(editor)).to_have_attribute("aria-pressed", "true")
    expect(focus(owner)).to_have_attribute("aria-pressed", "false")
    print("PASS focus", flush=True)
    owner.get_by_test_id("rf__node-test-product").click(timeout=5000)
    btn = lambda n: owner.get_by_role("button", name=n, exact=True).last
    btn("Получить преобразование").click(timeout=5000)
    endpoint = root + "/api/graphs/gpt/transformation-between"
    with owner.expect_request(endpoint) as request:
        btn("Получить преобразование").click(timeout=5000)
    body = request.value.post_data_json
    assert body["liveNodeId"] == node_id
    assert editor.request.post(endpoint, headers=origin, data=body).status == 409
    print("PASS duplicate transformation blocked", flush=True)
    btn("Добавить в общий граф").click(timeout=5000)

    def snapshot():
        return owner.request.get(root + graph).json()

    expect(node(owner, t)).to_have_count(1)
    import time

    until = time.monotonic() + 10
    while time.monotonic() < until:
        items = [
            n
            for n in snapshot()["graph"]["nodes"]
            if n["data"]["label"] == "Тестовое преобразование"
        ]
        if items:
            break
        owner.wait_for_timeout(300)
    assert len(items) == 1
    expect(focus(editor)).to_have_attribute("aria-pressed", "true")
    focus(editor).click(timeout=5000)
    expect(node(editor, items[0]["id"])).to_contain_text("Тестовое преобразование")
    print("PASS transformation", flush=True)

    # Alternatives are shared graph data. A local focus filter can hide them.
    def alternatives(values):
        op(
            kind="replace_step_alternatives",
            anchorId=node_id,
            direction="up",
            baseVersion=snapshot()["meta"]["version"],
            alternatives=values,
        )

    alternatives(
        [
            dict(
                index=0,
                label="Альтернатива QA",
                description="",
                position=dict(x=140, y=80),
            )
        ]
    )
    alt = editor.locator(".react-flow__node").filter(has_text="Альтернатива QA")
    expect(alt).to_have_count(1)
    alternatives([])
    expect(alt).to_have_count(0)
    print("PASS alternatives", flush=True)

    proposals = [
        dict(kind="add", id=str(uuid.uuid4()), label=f"QA пакет {i}") for i in range(5)
    ]

    def reply(route):
        req = route.request.post_data_json
        assert req["mode"] == "auto"
        result = dict(
            type="done",
            reply="Проверка",
            tools=[],
            usage=dict(requests=1),
            proposals=[] if req.get("continuation") else proposals,
        )
        route.fulfill(
            content_type="application/x-ndjson", body=json.dumps(result) + "\n"
        )

    editor.route("**/graphs/gpt/chat", reply)
    editor.get_by_role("button", name="Чат с ИИ", exact=True).click(timeout=5000)
    editor.get_by_role("button", name="Автопилот").click(timeout=5000)
    editor.locator("aside textarea").last.fill("Добавь пять продуктов")
    editor.get_by_role("button", name="Отправить", exact=True).click()
    for item in proposals:
        expect(node(owner, item["id"])).to_contain_text(item["label"], timeout=12000)
    print("PASS chat batch", flush=True)
    task = dict(
        kind="step",
        nodeId=node_id,
        stage="building",
        shared=True,
        direction="up",
        relatedNodeIds=[],
    )

    def start(page):
        return page.request.post(
            root + graph + "/live-build-activity",
            headers=origin,
            data=dict(task, taskId=str(uuid.uuid4())),
        )

    first = start(owner)
    assert first.status == 204, first.text()
    second = start(editor)
    assert second.status == 409, second.text()
    print("PASS duplicate blocked", flush=True)
    master = owner.get_by_role("button", name="Общий мастер", exact=True)
    master.click(timeout=10000)
    dialog = owner.get_by_role("dialog", name="Шаг вверх")
    dialog.get_by_text("Совместное построение").click(timeout=5000)
    expect(dialog).to_be_visible()
    owner.mouse.click(10, 10)
    expect(dialog).to_be_hidden()
    expect(master).to_be_visible()
    print("PASS backdrop", flush=True)
    browser.close()
