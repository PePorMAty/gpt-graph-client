from playwright.sync_api import sync_playwright, expect
from helpers import login, open_graph, graph, root, origin, node_id

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    owner = login(browser, "owner")
    editor = login(browser, "editor")
    open_graph(owner, "Граф для проверки")
    editor.add_init_script("""window.WebSocket = class extends WebSocket {
      constructor(...args){super(...args); if(this.url.includes('live-events'))window.stream=this}
    }""")
    editor.reload()
    open_graph(editor, "Граф для проверки", False)
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible()
    # Commit a competing move while the editor is still dragging.
    node = editor.locator('.react-flow__node[data-id="test-product"]')
    expect(node).to_be_visible()
    editor.wait_for_timeout(900)
    box = node.bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pos = lambda: next(
        n["position"]
        for n in owner.request.get(root + graph).json()["graph"]["nodes"]
        if n["id"] == node_id
    )
    initial = pos()
    editor.mouse.move(x, y)
    editor.mouse.down()
    editor.mouse.move(x + 55, y + 20, steps=6)
    target = dict(x=initial["x"] + 15, y=initial["y"])
    r = owner.request.post(
        root + graph + "/live-operations",
        headers=origin,
        data=dict(
            id=owner.evaluate("crypto.randomUUID()"),
            kind="move_nodes",
            moves=[dict(id=node_id, position=target, expectedPosition=initial)],
        ),
    )
    assert r.ok, r.text()
    editor.wait_for_timeout(650)
    with editor.expect_response(
        lambda r: "live-operations" in r.url and r.request.method == "POST",
        timeout=5000,
    ) as response:
        editor.mouse.up()
    assert response.value.status == 409, response.value.text()
    expect(editor.get_by_text("Узел уже переместили", exact=False)).to_be_visible()
    assert pos() == target
    print("conflict confirmed", node.get_attribute("style"))

    # A disconnected editor must replay the owner's next change.
    editor.context.set_offline(True)
    editor.evaluate("window.stream.close()")
    expect(owner.get_by_label("Участники графа (1)")).to_be_visible(timeout=12000)
    label = next(
        n["data"]["label"]
        for n in owner.request.get(root + graph).json()["graph"]["nodes"]
        if n["id"] == node_id
    )
    new = "Повторное подключение " + owner.evaluate("crypto.randomUUID().slice(0,4)")
    result = owner.request.post(
        root + graph + "/live-operations",
        headers=origin,
        data=dict(
            id=owner.evaluate("crypto.randomUUID()"),
            kind="edit_card",
            nodeId=node_id,
            fields=dict(label=new),
            expectedFields=dict(label=label),
        ),
    )
    assert result.ok, result.text()
    editor.context.set_offline(False)
    expect(editor.get_by_test_id("rf__node-" + node_id)).to_contain_text(
        new, timeout=30000
    )
    print("PASS replay", flush=True)
    # Wait for the new socket before checking that revocation removes it.
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible(timeout=15000)
    user = editor.request.get(root + "/api/auth/me").json()["user"]["id"]
    res = owner.request.post(
        root + "/api/auth/graph-access/test-live-operations.json/" + user,
        headers=origin,
        data={"role": None},
    )
    assert res.status == 204, res.text()
    expect(owner.get_by_label("Участники графа (1)")).to_be_visible(timeout=15000)
    assert editor.request.get(root + graph).status == 404
    expect(editor.get_by_text("Закрыть граф", exact=True)).to_be_visible()
    expect(editor.get_by_test_id("rf__node-" + node_id)).to_be_hidden()
    expect(owner.get_by_test_id("rf__node-" + node_id)).to_be_visible()
    print("PASS revoke")
