// Mocked: the F-14 notification banner on the patient dashboard (FR-NOTIF-12/13). The browser's push
// APIs are replaced before the page loads, so every state can be shown without a real push service.
const web = "http://localhost:3000";
const VAPID_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const ENDPOINT = "https://push.example.test/device-1";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

type Browser = {
  permission?: NotificationPermission;
  answer?: NotificationPermission;
  subscribed?: boolean;
  userAgent?: string;
  standalone?: boolean;
  noPush?: boolean;
};

function fakeSubscription(win: Window) {
  return {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: "p256dh-key", auth: "auth-key" } }),
    unsubscribe: () => {
      (win as unknown as { __unsubscribed: boolean }).__unsubscribed = true;
      return Promise.resolve(true);
    },
  };
}

function fakeBrowser(win: Window, browser: Browser) {
  if (browser.userAgent) Object.defineProperty(win.navigator, "userAgent", { value: browser.userAgent });
  if (browser.standalone) Object.defineProperty(win.navigator, "standalone", { value: true });
  if (browser.noPush) {
    delete (win as unknown as Record<string, unknown>).PushManager;
    return;
  }
  let subscription = browser.subscribed ? fakeSubscription(win) : null;
  const pushManager = {
    getSubscription: () => Promise.resolve(subscription),
    subscribe: (options: { applicationServerKey: ArrayBuffer }) => {
      (win as unknown as { __keyLength: number }).__keyLength = options.applicationServerKey.byteLength;
      subscription = fakeSubscription(win);
      return Promise.resolve(subscription);
    },
  };
  const registration = { pushManager };
  Object.defineProperty(win.navigator, "serviceWorker", {
    value: {
      register: cy.stub().as("register").resolves(registration),
      getRegistration: () => Promise.resolve(browser.subscribed ? registration : undefined),
      ready: Promise.resolve(registration),
    },
  });
  (win as unknown as Record<string, unknown>).PushManager = function PushManager() {};
  const FakeNotification = function Notification() {} as unknown as { permission: NotificationPermission; requestPermission: () => Promise<NotificationPermission> };
  FakeNotification.permission = browser.permission ?? "default";
  FakeNotification.requestPermission = () => {
    FakeNotification.permission = browser.answer ?? "granted";
    return Promise.resolve(FakeNotification.permission);
  };
  Object.defineProperty(win, "Notification", { value: FakeNotification, configurable: true });
}

function visitDashboard(browser: Browser = {}) {
  cy.visit(`${web}/patient/dashboard`, { onBeforeLoad: (win) => fakeBrowser(win, browser) });
}

const banner = () => cy.get('section[aria-labelledby="notifications-heading"]');

describe("F-14 notification banner", () => {
  beforeEach(() => {
    cy.intercept("GET", "/api/auth/me", { body: { user: { id: "patient-id", role: "patient" } } });
    cy.intercept("GET", "/api/appointments", { body: { appointments: [] } });
    cy.intercept("GET", "/api/appointments/policy-limits", { body: { limit: 5, window_days: 30, used: 0, remaining: 5 } });
    cy.intercept("GET", "/api/queue/live/*", { statusCode: 404, body: { error: "No active queue ticket found for today" } });
    cy.intercept("GET", "/api/notifications/vapid-public-key", { body: { public_key: VAPID_KEY } }).as("key");
    cy.intercept("POST", "/api/notifications/subscriptions", { statusCode: 201, body: { subscribed: true } }).as("save");
    cy.intercept("DELETE", "/api/notifications/subscriptions", { statusCode: 204 }).as("remove");
  });

  it("asks a patient without a subscription, then subscribes this device and saves it", () => {
    visitDashboard();
    banner().should("contain", "Turn on notifications to get your booking confirmation");
    banner().contains("button", "Turn on notifications").click();
    cy.wait("@save").its("request.body").should("deep.equal", {
      endpoint: ENDPOINT,
      expirationTime: null,
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    });
    cy.get("@register").should("have.been.calledWith", "/sw.js", { scope: "/" });
    // The base64url VAPID key reaches the browser as its 65 raw bytes.
    cy.window().its("__keyLength").should("equal", 65);
    banner().should("contain", "Notifications are on");
  });

  it("explains how to re-allow notifications when the patient refuses", () => {
    visitDashboard({ answer: "denied" });
    banner().contains("button", "Turn on notifications").click();
    banner().should("contain", "Notifications are blocked for this site");
    cy.get("@save.all").should("have.length", 0);
  });

  it("FR-NOTIF-13: on an iPhone in Safari, explains Add to Home Screen first", () => {
    visitDashboard({ userAgent: IPHONE, noPush: true });
    banner().should("contain", "On iPhone and iPad, notifications work once the portal is on your home screen");
    banner().should("contain", "Add to Home Screen");
    banner().contains("button", "Turn on notifications").should("not.exist");
  });

  it("on an iPhone opened from the home screen, offers notifications as usual", () => {
    visitDashboard({ userAgent: IPHONE, standalone: true });
    banner().contains("button", "Turn on notifications").should("be.visible");
  });

  it("stays out of the way on a device that is already on, and re-saves its subscription", () => {
    visitDashboard({ permission: "granted", subscribed: true });
    cy.wait("@save");
    banner().should("not.exist");
  });

  it("the bell opens the settings, and an on device can be turned off", () => {
    visitDashboard({ permission: "granted", subscribed: true });
    cy.wait("@save");
    cy.get('button[aria-label="Notification settings"]').click();
    banner().should("contain", "Notifications are on");
    banner().contains("button", "Turn off on this device").click();
    cy.wait("@remove").its("request.body").should("deep.equal", { endpoint: ENDPOINT });
    cy.window().its("__unsubscribed").should("equal", true);
    banner().contains("button", "Turn on notifications").should("be.visible");
  });

  it("closing it hides it for the rest of the visit", () => {
    visitDashboard();
    banner().find('button[aria-label="Close notification settings"]').click();
    banner().should("not.exist");
    cy.reload();
    cy.wait("@key");
    cy.contains("h1", "Good morning").should("be.visible");
    banner().should("not.exist");
  });

  it("shows nothing when the server has push turned off", () => {
    cy.intercept("GET", "/api/notifications/vapid-public-key", { body: { public_key: null } }).as("noKey");
    visitDashboard();
    cy.wait("@noKey");
    cy.contains("h1", "Good morning").should("be.visible");
    banner().should("not.exist");
  });

  it("fits a phone screen", () => {
    cy.viewport(375, 740);
    visitDashboard({ userAgent: IPHONE, noPush: true });
    banner().should("be.visible");
    cy.document().then((doc) => expect(doc.documentElement.scrollWidth).to.be.at.most(375));
  });
});
