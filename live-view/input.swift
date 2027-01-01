import Cocoa

// Line protocol on stdin:
// focus
// down <code> | up <code> | tap <code>
// text <utf8>
// click <x> <y> | mclick | rclick | mdown | mup | rdown | rup
// move <x> <y> | rel <dx> <dy> | look <dx> <dy> | lookend
// scroll <dy>
// release

let src = CGEventSource(stateID: .hidSystemState)
var held = Set<CGKeyCode>()
var leftDown = false
var rightDown = false
var cursor = CGEvent(source: nil)?.location ?? CGPoint(x: 640, y: 380)

func postKey(_ code: CGKeyCode, _ down: Bool) {
    CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: down)?.post(tap: .cghidEventTap)
}

func keyDown(_ code: CGKeyCode) {
    if held.contains(code) { return }
    held.insert(code)
    postKey(code, true)
}

func keyUp(_ code: CGKeyCode) {
    if !held.contains(code) { return }
    held.remove(code)
    postKey(code, false)
}

func buttonUp() {
    if leftDown {
        CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: cursor, mouseButton: .left)?.post(tap: .cghidEventTap)
        leftDown = false
    }
    if rightDown {
        CGEvent(mouseEventSource: src, mouseType: .rightMouseUp, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
        rightDown = false
    }
}

func releaseAll() {
    for code in held {
        postKey(code, false)
    }
    held.removeAll()
    buttonUp()
}

func focusRoblox() {
    let script = """
    tell application "System Events"
      if exists process "RobloxPlayer" then
        set frontmost of process "RobloxPlayer" to true
      end if
    end tell
    """
    var error: NSDictionary?
    NSAppleScript(source: script)?.executeAndReturnError(&error)
    if let loc = CGEvent(source: nil)?.location {
        cursor = loc
    }
}

func clampCursor(_ point: CGPoint) -> CGPoint {
    CGPoint(x: min(max(point.x, 1), 1278), y: min(max(point.y, 1), 798))
}

func moveMouse(_ point: CGPoint) {
    cursor = clampCursor(point)
    let type: CGEventType
    let button: CGMouseButton
    if leftDown {
        type = .leftMouseDragged
        button = .left
    } else if rightDown {
        type = .rightMouseDragged
        button = .right
    } else {
        type = .mouseMoved
        button = .left
    }
    CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: cursor, mouseButton: button)?.post(tap: .cghidEventTap)
}

func click(_ point: CGPoint) {
    moveMouse(point)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: cursor, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(8000)
    CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: cursor, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func rightClick() {
    CGEvent(mouseEventSource: src, mouseType: .rightMouseDown, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
    usleep(8000)
    CGEvent(mouseEventSource: src, mouseType: .rightMouseUp, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
    rightDown = false
}

func typeText(_ text: String) {
    for scalar in text.utf16 {
        var chars = [UniChar](arrayLiteral: scalar)
        let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true)
        down?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &chars)
        down?.post(tap: .cghidEventTap)
        let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false)
        up?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &chars)
        up?.post(tap: .cghidEventTap)
    }
}

while let line = readLine() {
    let parts = line.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: false)
    guard let cmd = parts.first else { continue }
    let rest = parts.count > 1 ? String(parts[1]) : ""
    switch cmd {
    case "focus":
        focusRoblox()
    case "down":
        if let code = UInt16(rest) { keyDown(code) }
    case "up":
        if let code = UInt16(rest) { keyUp(code) }
    case "tap":
        if let code = UInt16(rest) {
            postKey(code, true)
            usleep(12000)
            postKey(code, false)
        }
    case "text":
        typeText(rest)
    case "click":
        let nums = rest.split(separator: " ")
        if nums.count == 2, let x = Double(nums[0]), let y = Double(nums[1]) {
            click(CGPoint(x: x, y: y))
        }
    case "mclick":
        click(cursor)
    case "rclick":
        rightClick()
    case "mdown":
        if !leftDown {
            CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: cursor, mouseButton: .left)?.post(tap: .cghidEventTap)
            leftDown = true
        }
    case "mup":
        if leftDown {
            CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: cursor, mouseButton: .left)?.post(tap: .cghidEventTap)
            leftDown = false
        }
    case "move":
        let nums = rest.split(separator: " ")
        if nums.count == 2, let x = Double(nums[0]), let y = Double(nums[1]) {
            moveMouse(CGPoint(x: x, y: y))
        }
    case "rel":
        let nums = rest.split(separator: " ")
        if nums.count == 2, let dx = Double(nums[0]), let dy = Double(nums[1]) {
            moveMouse(CGPoint(x: cursor.x + dx, y: cursor.y + dy))
        }
    case "look":
        let nums = rest.split(separator: " ")
        if nums.count == 2, let dx = Double(nums[0]), let dy = Double(nums[1]) {
            if !rightDown {
                CGEvent(mouseEventSource: src, mouseType: .rightMouseDown, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
                rightDown = true
            }
            moveMouse(CGPoint(x: cursor.x + dx, y: cursor.y + dy))
        }
    case "lookend":
        if rightDown {
            CGEvent(mouseEventSource: src, mouseType: .rightMouseUp, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
            rightDown = false
        }
    case "rdown":
        if !rightDown {
            CGEvent(mouseEventSource: src, mouseType: .rightMouseDown, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
            rightDown = true
        }
    case "rup":
        if rightDown {
            CGEvent(mouseEventSource: src, mouseType: .rightMouseUp, mouseCursorPosition: cursor, mouseButton: .right)?.post(tap: .cghidEventTap)
            rightDown = false
        }
    case "scroll":
        if let dy = Int32(rest) {
            CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
        }
    case "release":
        releaseAll()
    default:
        break
    }
    print("ok")
    fflush(stdout)
}

releaseAll()
