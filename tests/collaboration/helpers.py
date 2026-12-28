from playwright.sync_api import sync_playwright, expect

root = "https://localhost:4396"
password = "test-password-local-only"


def login(browser, username, width=1602):
    ctx = browser.new_context(
        ignore_https_errors=True, viewport={"width": width, "height": 729}
    )
    page = ctx.new_page()
    page.goto(root)
    page.get_by_role("link", name="Войти", exact=True).click()
    page.get_by_label("Email").fill(username + "@example.test")
    page.get_by_label("Пароль", exact=True).fill(password)
    page.get_by_role("button", name="Войти", exact=True).click()
    expect(page.get_by_role("link", name="Библиотека")).to_be_visible(timeout=30000)
    return page


def open_graph(page, title, owned=True, shared=True):
    page.get_by_role("link", name="Библиотека").click()
    library = page.locator("aside")
    if owned:
        library.get_by_role(
            "button", name="Совместные" if shared else "Мои графы", exact=True
        ).click()
    library.get_by_text(title, exact=True).click()
    page.get_by_role("button", name="Открыть граф", exact=True).click()
    if shared:
        expect(page.get_by_text("Совместная работа", exact=True)).to_be_visible(
            timeout=30000
        )


graph = "/api/graph-files/test-live-operations.json"
origin = {"Origin": root}
node_id = "test-product"
