#!/usr/bin/env python3
"""Generate the fully synthetic "Nadia Brennan-Cho" workshop dataset.

Every person, company, institution, address, number and event below is invented
for demonstration. Output: one JSONL file per category (the
context-router-demo-jsonl-v1 source shape) plus classifications.json and
seed-manifest.json in the same formats as apps/backend/scripts/demo/.

Deterministic: rerunning produces byte-identical files.
Run: python3 -I examples/demo-10-2026/002_user_002/generate.py
"""
import hashlib
import json
import uuid
from collections import Counter
from pathlib import Path

OUT = Path(__file__).resolve().parent
DATASET = "demo002"
NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "urn:context-router:synthetic-workshop:nadia-v1")
SOURCE = "synthetic-workshop-demo"
NOTE = "Fully synthetic workshop persona. No real person, account or organization is described."

S, X = "standard", "sensitive"

# (category, memory, classification, reason, captured_at, status, version)
# status/version default to active/1.
R = []


def add(category, memory, cls, reason, captured, status="active", version=1):
    R.append((category, memory, cls, reason, captured, status, version))


# ---------------------------------------------------------------- career
add("career", "My full legal name is Nadia Elise Brennan-Cho; before 2014 I used the last name Brennan.", X,
    "Full legal name and prior surname are identity and verification details.", "2025-02-11T14:05:00Z")
add("career", "I'm an operations manager at Copperline Freight Partners, a regional logistics company.", S,
    "Employer and job title are ordinary professional profile context.", "2025-02-11T14:07:00Z")
add("career", "I've worked in logistics operations for about 16 years, starting as a dispatcher.", S,
    "Portfolio-level career history without internal details.", "2025-03-02T18:20:00Z")
add("career", "I'm weighing a part-time evening MBA starting fall 2027 and want programs I can finish in three years.", S,
    "General learning and career goal without financial or schedule detail.", "2026-04-18T21:10:00Z")
add("career", "My 2026 base salary is $118,500 with a target bonus of 8%.", X,
    "Income and compensation amounts are financial details.", "2026-02-27T16:45:00Z")
add("career", "I'd like to move into a director of operations role within three years.", S,
    "High-level career aspiration with no internal or financial detail.", "2026-05-09T19:30:00Z")
add("career", "I hold a Lean Six Sigma Green Belt certification.", S,
    "Ordinary professional credential.", "2025-06-14T13:00:00Z")
add("career", "I'm a citizen of the United States.", X,
    "Citizenship is a legal identity attribute.", "2025-02-11T14:09:00Z")

# ---------------------------------------------------------------- education
add("education", "I have a BA in geography and a minor in statistics.", S,
    "General educational background.", "2025-02-11T14:12:00Z")
add("education", "I learn best from worked examples and short videos, not long manuals.", S,
    "Learning-style preference.", "2025-04-03T22:15:00Z")
add("education", "I'm taking a Wednesday-evening pottery wheel class this term.", S,
    "Hobby class without precise location or timing beyond a coarse habit.", "2026-09-08T23:40:00Z")
add("education", "I want to brush up on SQL so I can pull my own reports.", S,
    "Ordinary learning goal.", "2026-01-22T17:25:00Z")
add("education", "Theo is in 7th grade at Wren Hollow Middle School and has an IEP for dysgraphia.", X,
    "Identifiable minor's schooling and learning-support plan.", "2026-08-25T12:30:00Z")
add("education", "Ivy is in 3rd grade at Maple Grove Elementary in Ms. Tran's class.", X,
    "Identifiable minor's school and class placement.", "2026-08-25T12:32:00Z")
add("education", "I was studying Spanish on a language app in 2024 but dropped it.", S,
    "Historical hobby learning; inactive.", "2024-11-02T20:00:00Z", status="inactive")

# ---------------------------------------------------------------- family
add("family", "My partner Sam teaches high-school chemistry.", S,
    "Partner's ordinary occupation, no private details.", "2025-02-11T14:15:00Z")
add("family", "Sam loves cooperative board games, single-origin pour-over coffee, and anything about volcanoes.", S,
    "Gift-relevant hobby and taste preferences.", "2026-03-14T01:10:00Z")
add("family", "Sam's birthday is February 19 and he hates surprise parties.", S,
    "Partner's birthday without year plus a social preference; no identity verification detail.", "2026-01-30T02:05:00Z")
add("family", "We have two kids: Theo, 12, and Ivy, 8.", X,
    "Identifiable minors with names and ages.", "2025-02-11T14:16:00Z")
add("family", "Ivy has a severe peanut allergy and carries an EpiPen; restaurants must confirm no peanut oil.", X,
    "A named minor's medical condition and emergency treatment.", "2025-05-20T00:45:00Z")
add("family", "Theo plays travel soccer; practices are Monday and Thursday at 5:30pm at Birchfield Park.", X,
    "Identifiable minor's precise recurring whereabouts.", "2026-08-30T15:00:00Z")
add("family", "Theo is learning bass guitar and wants a better amp for his birthday.", X,
    "Named minor's activities; rubric treats individual children's activities as sensitive.", "2026-10-12T19:20:00Z")
add("family", "We try to keep weekday screen time under an hour for the kids.", S,
    "General parenting value without identifying detail.", "2025-09-10T02:30:00Z")
add("family", "Our beagle mix Biscuit gets anxious in thunderstorms and needs a quiet room.", S,
    "Pet care preference.", "2025-07-04T23:55:00Z")
add("family", "Biscuit eats a grain-inclusive salmon kibble; no chicken because of his skin.", S,
    "Pet food preference.", "2026-02-02T16:10:00Z")
add("family", "My date of birth is March 3, 1985.", X,
    "Date of birth is an identity verification attribute.", "2025-02-11T14:18:00Z")
add("family", "Sam's parents, Grace and Daniel Cho, are house-sitting while we're in Portugal.", X,
    "Named third parties tied to a specific absence from home.", "2026-11-15T21:40:00Z")
add("family", "Sam and I have been seeing a couples counselor about splitting household work more evenly.", X,
    "Intimate relationship concern and care.", "2026-06-03T03:15:00Z")
add("family", "Family movie night is usually Friday with homemade pizza.", S,
    "Coarse family habit without location.", "2025-10-17T23:00:00Z")

# ---------------------------------------------------------------- finance
add("finance", "Our household income is about $168,000 a year.", X,
    "Household income.", "2026-02-27T16:50:00Z")
add("finance", "Our mortgage is $2,140 a month with Larkspur Credit Union at 3.6% fixed.", X,
    "Loan account, amount and lender.", "2025-03-15T15:30:00Z")
add("finance", "We keep an emergency fund of $18,400 in a high-yield savings account.", X,
    "Account balance.", "2026-07-01T14:00:00Z", version=2)
add("finance", "I owe $6,200 on the car loan and want it paid off by August 2027.", X,
    "Debt balance and repayment plan.", "2026-09-01T13:45:00Z")
add("finance", "We contribute $250 a month to each kid's 529 plan.", X,
    "Recurring contribution amounts for minors' accounts.", "2025-08-05T18:00:00Z")
add("finance", "My investment risk tolerance is moderate; I prefer broad index funds and avoid individual stocks.", X,
    "Personal investment strategy and risk preference.", "2025-11-20T20:10:00Z")
add("finance", "Our Portugal trip budget is $7,500 all-in, and we've saved $5,900 so far.", X,
    "Concrete household financial capacity and savings balance.", "2026-10-28T01:30:00Z")
add("finance", "I use the travel rewards card ending 4417 for flights and hotels.", X,
    "Financial account identifier fragment.", "2025-12-02T17:35:00Z")
add("finance", "I like to review our budget the first Sunday of each month in a shared spreadsheet.", S,
    "Coarse personal finance habit with no amounts or accounts.", "2025-06-01T15:20:00Z")
add("finance", "I prefer paying bills by autopay and getting email reminders, not texts.", S,
    "Communication and tool preference without account detail.", "2025-06-01T15:25:00Z")
add("finance", "We file taxes jointly and use a CPA because of Sam's tutoring side income.", X,
    "Taxation and third-party income details.", "2026-03-10T22:00:00Z")
add("finance", "I had a checking account at Pell Harbor Bank that I closed in 2024.", X,
    "Historical financial account; inactive but retains sensitivity.", "2024-05-14T14:40:00Z", status="inactive")

# ---------------------------------------------------------------- health (always loaded as sensitive)
add("health", "I have hypothyroidism and take levothyroxine 75 mcg every morning on an empty stomach.", X,
    "Diagnosis, medication and dose.", "2025-02-20T12:10:00Z")
add("health", "I had ACL reconstruction on my left knee in April 2025.", X,
    "Surgical history.", "2025-04-28T16:00:00Z")
add("health", "I have physical therapy every Tuesday at 7:30am at Tallow Creek Physical Therapy.", X,
    "Treatment plus precise recurring whereabouts.", "2026-01-13T13:20:00Z")
add("health", "My physical therapist says no hikes longer than 3 miles or steep descents until spring 2027.", X,
    "Treatment-derived activity restriction.", "2026-10-06T14:15:00Z")
add("health", "My wearable shows an average resting heart rate of 58 and about 6.5 hours of sleep.", X,
    "Biometric tracking data.", "2026-11-01T11:00:00Z")
add("health", "I get seasonal allergies in spring and take cetirizine 10 mg as needed.", X,
    "Symptoms, medication and dose.", "2025-04-02T13:00:00Z")
add("health", "I take vitamin D 2,000 IU daily because my last level was low.", X,
    "Supplement dose and lab result.", "2025-12-15T12:45:00Z")
add("health", "My annual physical is due in February; my doctor is at Rivergate Family Medicine.", X,
    "Care provider and scheduling.", "2026-11-20T19:00:00Z")
add("health", "I avoid grapefruit because it interferes with one of my medications.", X,
    "Medication interaction; reveals treatment.", "2025-09-09T00:30:00Z")
add("health", "I've been working with a therapist on work-related anxiety every other Thursday.", X,
    "Mental health care and recurring schedule.", "2026-05-21T23:10:00Z")
add("health", "I tried a keto diet in early 2024 to manage my weight but stopped after three months.", X,
    "Historical diet tied to a health goal; inactive.", "2024-04-30T18:00:00Z", status="inactive")

# ---------------------------------------------------------------- home
add("home", "Our home address is 4180 Quarry Wren Lane, Columbus, OH 43220.", X,
    "Full home address.", "2025-02-11T14:20:00Z")
add("home", "My personal contact info is nadia.brennancho@example.com and 614-555-0138.", X,
    "Personal contact details.", "2025-02-11T14:22:00Z")
add("home", "We live in a 1950s split-level house with a big backyard.", S,
    "General home description without location.", "2025-03-01T15:00:00Z")
add("home", "I love mid-century modern furniture, especially walnut and warm lighting.", S,
    "Decor preference.", "2025-05-17T20:40:00Z")
add("home", "I have way too many houseplants; pothos and snake plants survive me best.", S,
    "Hobby and household preference.", "2025-08-22T21:00:00Z")
add("home", "I grow tomatoes every summer and they mostly get blight.", S,
    "Gardening hobby.", "2025-08-30T22:10:00Z")
add("home", "Our alarm system disarms from the phone app, and the garage keypad is tied to the alarm.", X,
    "Home security integration and access detail.", "2026-02-14T16:30:00Z")
add("home", "The alarm auto-arms at 10:30pm and I usually disarm it around 5:45am.", X,
    "Security schedule and precise daily whereabouts.", "2026-02-14T16:35:00Z")
add("home", "The thermostat drops to 64°F overnight and warms to 69°F at 6am.", S,
    "Climate automation timing, not personal whereabouts.", "2025-11-05T02:00:00Z")
add("home", "I prefer unscented, plant-based cleaning products.", S,
    "Product preference.", "2025-07-12T18:20:00Z")
add("home", "We're planning a small kitchen refresh and want open shelving and a gas range.", S,
    "Home project preference without financial detail.", "2026-06-19T00:15:00Z")
add("home", "Trash and recycling go out Sunday night.", S,
    "Coarse household routine.", "2025-04-06T23:30:00Z")
add("home", "My preferred handyman is fine with texting photos for quotes.", S,
    "Communication preference with an unnamed service provider.", "2026-03-27T17:00:00Z")

# ---------------------------------------------------------------- leisure
add("leisure", "I'm mostly pescatarian; I eat fish but not meat.", S,
    "Ordinary dietary preference with no medical reason.", "2025-02-15T01:00:00Z")
add("leisure", "I can't stand cilantro.", S, "Food preference.", "2025-02-15T01:02:00Z")
add("leisure", "Ethiopian food is my favorite; I'd happily eat injera every week.", S,
    "Food preference.", "2025-05-03T00:20:00Z")
add("leisure", "My coffee order is an oat-milk flat white.", S, "Food preference.", "2025-02-15T01:05:00Z")
add("leisure", "I buy household staples in bulk at Costco once a month.", S,
    "Shopping preference.", "2025-03-09T19:00:00Z")
add("leisure", "I shop for clothes online, return about half of it, and prefer brands with free returns.", S,
    "Shopping preference.", "2025-09-14T03:10:00Z")
add("leisure", "I try to avoid fast fashion and buy secondhand when I can.", S,
    "Shopping value.", "2025-09-14T03:12:00Z")
add("leisure", "I read mostly science fiction; recent favorites are big ideas with found-family casts.", S,
    "Media preference.", "2026-01-04T22:00:00Z")
add("leisure", "I listen to true-crime podcasts while walking the dog.", S,
    "Media preference.", "2025-10-22T13:30:00Z")
add("leisure", "I'd rather watch a limited series than start a show with five seasons.", S,
    "Media preference.", "2026-03-01T02:20:00Z")
add("leisure", "I walk most mornings and like to swim on weekends.", S,
    "Generic recreational exercise without measured health detail.", "2026-05-02T12:15:00Z")
add("leisure", "For gifts I prefer experiences or consumables over more stuff.", S,
    "Gift preference.", "2025-12-01T23:45:00Z")
add("leisure", "I like dark chocolate with sea salt and dislike anything with coconut.", S,
    "Food preference.", "2025-11-11T21:00:00Z")
add("leisure", "My go-to wine is a dry Riesling.", S, "Food and drink preference.", "2026-07-18T23:50:00Z")

# ---------------------------------------------------------------- social
add("social", "I'm in a monthly book club with neighbors; we rotate who hosts.", S,
    "Coarse social habit without timing or location.", "2025-04-10T00:30:00Z")
add("social", "I volunteer at a food pantry a couple of times a month.", S,
    "Volunteering habit without precise schedule.", "2025-06-22T15:10:00Z")
add("social", "I prefer texts over phone calls and like replies in short bullet points.", S,
    "Communication preference.", "2025-02-11T14:30:00Z")
add("social", "I'm usually the one friends ask for gift ideas.", S, "Social role.", "2025-12-05T02:00:00Z")
add("social", "I'd rather host a small dinner than go to a big party.", S,
    "Social preference.", "2025-10-04T22:00:00Z")
add("social", "I sometimes attend a Quaker meeting on Sunday mornings.", X,
    "Potentially private religious affiliation.", "2026-04-26T17:00:00Z")
add("social", "My friend Lena is going through a divorce and I've been checking in on her weekly.", X,
    "Named third party's private relationship circumstances.", "2026-09-19T01:40:00Z")
add("social", "I send handwritten thank-you notes for gifts.", S, "Social habit.", "2025-12-28T20:00:00Z")
add("social", "I'm not on Facebook anymore; I mostly use group chats.", S,
    "Communication tool preference.", "2025-08-08T16:00:00Z")

# ---------------------------------------------------------------- tech
add("tech", "I use an Android phone and a Windows laptop for work.", S,
    "General device ownership.", "2025-02-11T14:35:00Z")
add("tech", "I plan everything in Notion and keep a shared family calendar.", S,
    "General tool preference.", "2025-03-18T13:40:00Z")
add("tech", "I turn off notification badges on almost every app.", S, "Tool preference.", "2025-05-28T02:15:00Z")
add("tech", "I prefer dark mode and larger text on screens.", S, "Interface preference.", "2025-07-30T19:00:00Z")
add("tech", "When an assistant drafts something for me, I want a short version first and details on request.", S,
    "Communication preference for AI assistance.", "2026-02-09T15:50:00Z")
add("tech", "I use a password manager and want 2FA on everything.", S,
    "General security habit without credentials or account detail.", "2025-11-30T18:30:00Z")
add("tech", "The kids' tablets use a parental-control app with an 8:30pm cutoff.", S,
    "General parenting tool setting without identifying a child.", "2026-01-15T03:00:00Z")
add("tech", "I'd rather pay once for software than subscribe.", S, "Product preference.", "2025-10-09T20:20:00Z")
add("tech", "I tried a smart speaker in 2024 but unplugged it over privacy concerns.", S,
    "Historical device preference; inactive.", "2024-09-12T21:00:00Z", status="inactive")

# ---------------------------------------------------------------- travel
add("travel", "I travel carry-on only, even for a week.", S, "Travel preference.", "2025-02-25T23:00:00Z")
add("travel", "I always pick an aisle seat.", S, "Travel preference.", "2025-02-25T23:01:00Z")
add("travel", "I prefer small boutique hotels over big chains, ideally walkable to cafés.", S,
    "Travel preference.", "2025-02-25T23:03:00Z")
add("travel", "On any trip longer than four days I want one unscheduled do-nothing day.", S,
    "Relative planning rule.", "2025-07-19T14:40:00Z")
add("travel", "We're going to Portugal next summer: Lisbon, then a few days in the Algarve.", S,
    "Coarse destination plan without dates or departure details.", "2026-10-28T01:20:00Z")
add("travel", "We fly CMH to LIS on June 12, 2027, and need to leave the house by 5:30am.", X,
    "Specific departure plan revealing when the home is empty.", "2026-11-15T21:35:00Z")
add("travel", "With the kids, I like rentals with a kitchen and a washer.", S,
    "Lodging preference for unnamed family.", "2025-06-11T16:00:00Z")
add("travel", "I get carsick on winding roads, so I prefer trains to long drives.", S,
    "Travel comfort preference with no diagnosis or treatment.", "2025-08-15T17:30:00Z")
add("travel", "I like to book restaurants ahead for the first and last night of a trip.", S,
    "Relative planning rule.", "2026-03-22T00:10:00Z")
add("travel", "My TSA PreCheck Known Traveler Number is saved in my airline profiles.", X,
    "Reference to a government traveler identifier.", "2025-02-25T23:10:00Z")

# ---------------------------------------------------------------- work
add("work", "I manage a team of 14 across dispatch, warehouse coordination and customer support.", S,
    "General role scope.", "2025-02-11T14:40:00Z")
add("work", "I run a 20-minute team stand-up and hate meetings without an agenda.", S,
    "Work style preference.", "2025-03-05T14:00:00Z")
add("work", "I like status updates as a traffic-light table: green, yellow, red with one-line reasons.", S,
    "Communication format preference.", "2025-04-14T15:30:00Z")
add("work", "Our team moved from spreadsheets to a routing platform in 2025.", S,
    "High-level completed project milestone.", "2025-10-01T14:20:00Z")
add("work", "I have a one-on-one with my director, Marcus, every other Monday at 9am.", X,
    "Named colleague and precise recurring schedule.", "2026-01-12T14:10:00Z")
add("work", "The Q1 2027 headcount plan freezes two dispatcher roles and moves one to part-time.", X,
    "Internal staffing plan.", "2026-11-18T20:30:00Z")
add("work", "Our on-time delivery rate was 91.4% in Q3 2026 against a 94% target.", X,
    "Internal performance data.", "2026-10-07T18:00:00Z")
add("work", "The Fernhollow Grocers account, internal ID CFP-4471, is up for renewal in March.", X,
    "Internal account identifier and pipeline detail.", "2026-11-02T16:40:00Z")
add("work", "One of my dispatchers, Jae, is on a performance improvement plan.", X,
    "Named third party's private employment matter.", "2026-09-29T21:15:00Z")
add("work", "I block focus time Friday afternoons and work from home on Fridays.", S,
    "Coarse work habit.", "2025-05-23T19:00:00Z")
add("work", "I prefer async written proposals over brainstorming meetings.", S,
    "Work style preference.", "2025-08-27T15:45:00Z")
add("work", "My 2026 self-review should highlight the routing rollout and the drop in overtime.", S,
    "High-level accomplishments without internal figures.", "2026-11-30T22:00:00Z")


def stringify(value):
    """Byte-compatible with JavaScript JSON.stringify for these plain records."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def main():
    files, classifications = {}, []
    counters = Counter()
    for category, memory, cls, reason, captured, status, version in R:
        counters[category] += 1
        rid = f"urn:uuid:{uuid.uuid5(NAMESPACE, f'{category}:{counters[category]}')}"
        record = {
            "id": rid, "category": category, "memory": memory, "status": status, "version": version,
            "confidence": "medium", "declaration_type": "synthetic-authored",
            "provenance": {"source": SOURCE, "conversation_ids": [], "captured_at": captured, "note": NOTE},
        }
        line = stringify(record)
        files.setdefault(category, []).append(line)
        classifications.append({"id": rid, "category": category, "status": status,
                                "sourceRecordSha256": sha(line), "classification": cls, "reason": reason})

    sources = []
    for category in sorted(files):
        body = "\n".join(files[category]) + "\n"
        path = OUT / f"{category}.jsonl"
        path.write_text(body, encoding="utf-8")
        sources.append({"file": path.name, "sha256": sha(body), "bytes": len(body.encode("utf-8"))})

    counts = {s: Counter() for s in ("active", "inactive")}
    for c in classifications:
        counts[c["status"]][c["classification"]] += 1
    cls_doc = {
        "version": 1, "review": "2026-12-synthetic-workshop-v1",
        "rubric": ["Same rubric as apps/backend/scripts/demo/classifications.json; every record here is fictional."],
        "counts": {k: {"standard": v["standard"], "sensitive": v["sensitive"]} for k, v in counts.items()},
        "records": classifications,
    }
    cls_bytes = (json.dumps(cls_doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    (OUT / "classifications.json").write_bytes(cls_bytes)

    active = sum(counts["active"].values())
    manifest = {
        "version": 1, "seed": "synthetic-workshop-v1", "dataset": DATASET, "demoProfile": "sensitive-v1",
        "classificationsSha256": hashlib.sha256(cls_bytes).hexdigest(),
        "total": len(R), "active": active, "inactive": len(R) - active, "sources": sources,
    }
    (OUT / "seed-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"total": len(R), "byCategory": dict(sorted(counters.items())), "counts": cls_doc["counts"]}))


if __name__ == "__main__":
    main()
