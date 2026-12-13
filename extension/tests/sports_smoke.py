"""Exercise the extension and desktop popup with all school requests intercepted locally."""
import json
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from desktop import build_chromium_launch_args,open_desktop_popup

EXT=ROOT/"extension"
out=ROOT/"build"
out.mkdir(exist_ok=True)
venue=json.loads((EXT/"catalog.json").read_text(encoding="utf-8"))["venues"][0]
sport=next(m for m in venue["motions"] if m["name"]=="篮球")
date=datetime.now(timezone(timedelta(hours=8))).date().isoformat()
events=[]
errors=[]
unknown=False
login_stage="ready"
def route(r):
    url=r.request.url.split("?")[0]
    if url.endswith("/pc/"):
        if login_stage=="guest":
            r.fulfill(content_type="text/html",body='<meta charset="utf-8"><button>校内人员登录</button>')
            return
        if login_stage=="home" and "locale=zh" not in r.request.url:
            r.fulfill(content_type="text/html",body='<meta charset="utf-8"><div>首页 | 我的订单</div>')
            return
        r.fulfill(content_type="text/html",body=f"""<meta charset="utf-8"><div class="el-tabs__item is-active">{sport['name']}</div>
            <ul class="leftUl"><li>09:00</li><li>09:30</li><li>10:30</li></ul>""")
        return
    key=url.split("/")[-1]
    events.append(key)
    def ok(data):
        r.fulfill(json={"code":0,"data":data})
    if key=="currentUser":ok({"userType":"mock"})
    elif key=="list":r.fulfill(json={"code":0,"total":1,"rows":[{"venueName":venue["name"],"venueId":venue["id"],"campusName":venue["campus"],"openTime":venue["hours"]}]})
    elif key=="queryVenueById":
        ok({"venueId":venue["id"],"venueName":venue["name"],"motionTypes":[{"id":"other","name":"网球"},sport]})
    elif key=="queryFieldReserveSituationIsFull":
        assert r.request.post_data_json["feildType"]==sport["id"]
        ok([{"date":date,"dateId":"d"}])
    elif key=="queryFieldSituation":
        assert r.request.post_data_json["fieldType"]==sport["id"]
        if sport["name"]=="健身房":
            ok([{"fieldId":str(i),"fieldName":f"场地1-{i}","fieldDetailStatus":"3",
                 "priceList":[{"status":"-3","sign":"mock","count":0,"flag":"0","price":"5"},
                              {"status":"0","sign":"mock","count":i*gym_count,"price":"5","flag":"0"}]} for i in [1,2]])
            return
        ok([{"fieldId":str(i),"fieldName":f"场地1-{i}","fieldDetailStatus":"2",
             "priceList":[{"status":-1,"sign":"mock","count":0,"price":"8"},
                          {"status":0,"sign":"mock","count":1,"price":"8"}]} for i in [1,2]])
    elif key=="ConfirmOrder":
        assert r.request.headers.get("sid") and r.request.headers.get("tim")
        if unknown:r.fulfill(json={"code":500,"msg":"服务器错误"})
        else:ok("mock-order")
    elif key=="personalOrderDetail":
        ok({"venueid":venue["id"],"orderstateid":"0","space":[{"scheduleDate":date,"scheduleTime":"09:30-10:30","subSiteId":"2","subSitename":"场地1-2"}]})
    else:
        errors.append(key)
        r.abort()
with tempfile.TemporaryDirectory() as prof,sync_playwright() as p:
    ctx=p.chromium.launch_persistent_context(prof,channel="chromium",headless=True,args=build_chromium_launch_args(EXT)+["--host-resolver-rules=MAP sports.sjtu.edu.cn ~NOTFOUND"])
    ctx.route("https://sports.sjtu.edu.cn/**",route)
    ctx.on("page",lambda page:page.on("pageerror",lambda e:errors.append(str(e))))
    w=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    page=open_desktop_popup(ctx,w,w.url.split("/")[2])
    from urllib.parse import quote
    link="https://sports.sjtu.edu.cn/pc/?locale=zh#/apointmentDetails/1/"+venue["id"]+"/"+quote(quote(sport["name"]))+"/0"
    school=ctx.new_page()
    school.goto(link)
    ctx.new_page().goto("https://sports.sjtu.edu.cn/pc/#/Venue/1")
    page.set_default_timeout(9000)
    def click(id):page.locator("#"+id).click()
    def wait(exp):page.wait_for_function("()=>"+exp)
    def done(text):wait("document.querySelector('#badge').textContent==='"+text+"'")
    try:
        wait("document.body.dataset.ready")
        assert page.locator("#campus option").count()==6
        page.select_option("#sport",label="篮球")
        page.select_option("#venue",label="南区体育馆")
        assert page.locator("#today").count()==0
        assert "~" in page.input_value("#dates")
        page.fill("#dates",date+"~"+date)
        page.fill("#interval","33")
        assert page.locator("#login").count()==0
        assert "打开预约页" in page.inner_text("#open")
        def simulate_login(action):
            global login_stage
            login_stage="guest"
            school.reload()
            school.get_by_text("校内人员登录").wait_for(timeout=3000)
            initial=len(ctx.pages)
            click(action)
            wait("document.querySelector('#info').innerText.includes('完成登录')")
            assert page.is_visible("#cancelWait")
            login_stage="home"
            school.goto("https://sports.sjtu.edu.cn/pc/#/")
            school.wait_for_url(link,timeout=7000)
            wait("document.querySelector('#cancelWait').hidden")
            assert len(ctx.pages)==initial
            login_stage="ready"
        login_stage="guest"
        school.reload()
        click("open")
        page.wait_for_selector("#cancelWait:visible")
        click("cancelWait")
        wait("document.querySelector('#info').innerText.includes('已取消')")
        assert not page.is_disabled("#sync")
        simulate_login("open")
        assert "queryFieldSituation" not in events
        assert "已打开南区体育馆" in page.inner_text("#info")
        simulate_login("sync")
        page.wait_for_selector("#grid:visible")
        assert events.count("queryFieldSituation")==1
        assert "ConfirmOrder" not in events
        assert page.input_value("#dates")==date+"~"+date
        assert page.input_value("#interval")=="33"
        assert page.locator('#fields [aria-pressed=true]').count()==2
        click("clear")
        page.locator("#fields button").nth(1).click()
        page.locator("#times button").nth(1).click()
        page.fill("#group","半场")
        click("addGroup")
        page.fill("#plan","南体篮球")
        click("save")
        page.reload()
        wait("document.body.dataset.ready")
        page.select_option("#plans",label="南体篮球")
        assert page.input_value("#dates")==date+"~"+date
        assert page.locator('#fields [aria-pressed=true]').count()==1
        for width in [320,380,1010]:
            page.set_viewport_size({"width":width,"height":910})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),width
        page.screenshot(path=str(out/"sports.png"),full_page=True)
        click("start")
        wait("document.querySelector('#slots').innerText.includes('场地1-2')")
        click("stop")
        assert page.locator("#classic, a[href*=tennis]").count()==0
        page.reload()
        wait("document.body.dataset.ready")
        page.wait_for_function("()=>document.querySelector('#slots').innerText.includes('场地1-2')")
        assert "ConfirmOrder" not in events
        click("rush")
        assert page.locator("#auto").is_hidden()
        assert page.locator('#fields [aria-pressed=true]').count()==1
        assert page.locator('#times [aria-pressed=true]').count()==1
        click("clear")
        page.locator("#fields button").nth(1).click()
        page.locator("#fields button").nth(0).click()
        page.fill("#ahead","0")
        page.fill("#release",datetime.now(timezone(timedelta(hours=8))).strftime("%H:%M:%S"))
        click("start")
        done("已核实订单")
        assert events.count("ConfirmOrder")==1
        logs_text=page.locator("#logs").text_content() or ""
        assert 0<=logs_text.index("开始定时抢场")<logs_text.index("已核实抢场成功")
        ctx.new_page().goto(link)
        click("monitor")
        assert page.locator('#fields [aria-pressed=true]').count()==2
        assert page.locator('#times [aria-pressed=true]').count()==1
        assert not page.is_checked("#auto")
        page.locator("#fields button").nth(0).click()
        click("auto")
        click("start")
        wait("document.querySelector('#badge').textContent==='已核实订单' && document.querySelector('#message').textContent.includes('待付款')")
        assert events.count("ConfirmOrder")==2
        ctx.new_page().goto(link)
        unknown=True
        click("rush")
        click("start")
        done("请核对订单")
        assert events.count("ConfirmOrder")==3
        click("refresh")
        wait("document.querySelector('#info').innerText.includes('已更新')")
        assert page.locator("#campus option").count()==1
        # A separate mock venue exercises the same controller with multi-seat inventory.
        unknown=False
        gym_count=5
        venue=next(v for v in json.loads((EXT/"catalog.json").read_text(encoding="utf-8"))["venues"] if v["name"]=="学生中心")
        sport=next(m for m in venue["motions"] if m["name"]=="健身房")
        link="https://sports.sjtu.edu.cn/pc/?locale=zh#/apointmentDetails/1/"+venue["id"]+"/"+quote(quote(sport["name"]))+"/0"
        ctx.new_page().goto(link)
        click("refresh")
        wait("document.querySelector('#sport').innerText.includes('健身房')")
        page.select_option("#sport",label="健身房")
        click("monitor")
        click("sync")
        page.wait_for_selector("#capacity:visible")
        assert "合计余 15 人" in page.inner_text("#times")
        assert "暂无可约" in page.inner_text("#times")
        assert "只预约 1 人" in page.inner_text("#strategy")
        assert not page.is_checked("#auto")
        page.locator("#fields button").nth(0).click()
        page.locator("#times button").nth(1).click()
        assert "余 10 人" in page.inner_text("#times")
        page.fill("#dates",date)
        gym_count=3
        click("start")
        wait("document.querySelector('#slots').innerText.includes('查询时余 6 人')")
        click("stop")
        assert events.count("ConfirmOrder")==3
        for width in [320,380,1010]:
            page.set_viewport_size({"width":width,"height":910})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),width
        page.screenshot(path=str(out/"gym-preview.png"),full_page=True)
        click("rush")
        page.fill("#ahead","0")
        page.fill("#release",datetime.now(timezone(timedelta(hours=8))).strftime("%H:%M:%S"))
        click("start")
        done("已核实订单")
        assert events.count("ConfirmOrder")==4
        assert "查询时余 6 人" in page.inner_text("#slots")
        assert not errors,errors
        print("PASS login return for open + sync, cancellation, desktop, 6 campuses, 3 widths, groups, presets, monitor, reminder, priority, rush + monitor orders, uncertain stop, directory refresh, gym capacity + single admission")
    except Exception:
        print(page.locator("body").inner_text(),events,errors)
        page.screenshot(path=str(out/"sports-error.png"),full_page=True)
        raise
    finally:ctx.close()
