from playwright.sync_api import sync_playwright, expect
from helpers import login, open_graph, graph, root, origin, node_id

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    owner = login(browser, "owner")
    editor = login(browser, "editor")
    trash = root + "/api/auth/trash"
    restore = trash + "/test-live-operations.json/restore"
    assert owner.request.delete(root + graph, headers=origin).status == 204
    assert editor.request.get(trash).json()["data"] == []
    assert editor.request.post(restore, headers=origin, data={}).status == 404
    owner.get_by_role("link", name="Библиотека").click()
    owner.get_by_role("button", name="Корзина").click(timeout=5000)
    dialog = owner.get_by_role("dialog", name="Корзина графов")
    expect(dialog).to_contain_text("Граф для проверки")
    dialog.get_by_text("Восстановить", exact=True).click()
    expect(dialog).to_contain_text("Корзина пуста")
    dialog.get_by_text("Закрыть").click()
    assert editor.request.get(root + graph).ok
    print("PASS restore", flush=True)
    open_graph(owner, "Граф для проверки")
    open_graph(editor, "Граф для проверки", False)
    expect(owner.get_by_label("Участники графа (2)")).to_be_visible()
    for page in [owner, editor]:
        node = page.get_by_test_id("rf__node-" + node_id)
        expect(node).to_contain_text("Продукт А")
        expect(node).not_to_contain_text("1/4")
        node.click()
    owner.get_by_role("button", name="Редактировать", exact=True).first.click(
        timeout=5000
    )
    warning = editor.get_by_text("редактирует поле «Описание»", exact=False)
    expect(warning).to_be_visible()
    owner.get_by_role("button", name="Готово", exact=True).first.click()
    expect(warning).to_have_count(0)
    editor.get_by_role("button", name="История", exact=True).click(timeout=5000)
    expect(editor.get_by_text("Нет записи о создании")).to_be_visible()
    for old, new in [
        ("Исходное описание", "Проверка истории"),
        ("Проверка истории", "Исходное описание"),
    ]:
        result = owner.request.post(
            root + graph + "/live-operations",
            headers=origin,
            data=dict(
                id=owner.evaluate("crypto.randomUUID()"),
                kind="edit_card",
                nodeId=node_id,
                fields=dict(description=new),
                expectedFields=dict(description=old),
            ),
        )
        assert result.ok, result.text()
    expect(editor.get_by_text("Карточка изменена", exact=True)).to_have_count(2)
    expect(editor.get_by_text("Владелец ·", exact=False).first).to_be_visible()
    browser.close()
    print("PASS editing and history")
