import AppKit
import QuartzCore
var events:[[String:Any]]=[]
func emit(_ value:[String:Any]){events.append(value)}
@main struct AlignmentTests {
 static func main() throws {
  _ = NSApplication.shared;NSApp.setActivationPolicy(.accessory)
  let root=URL(fileURLWithPath:NSTemporaryDirectory()).appendingPathComponent(UUID().uuidString);try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true);defer{try? FileManager.default.removeItem(at:root)}
  let board=NSPasteboard.withUniqueName()
  defer {board.releaseGlobally()}
  let urls=["六月","七月"].map{root.appendingPathComponent($0).appendingPathComponent("Tidal.png")}
  for (index,url) in urls.enumerated() {
   try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true)
   try Data([UInt8(index)]).write(to:url)
  }
  precondition(WorkShelfClipboard.put(urls,pathsOnly:false,on:board))
  let received=board.readObjects(forClasses:[NSURL.self],options:[.urlReadingFileURLsOnly:true]) as? [URL]
  precondition(received==urls)
  for (index,url) in (received ?? []).enumerated() {
   let data=try Data(contentsOf:url)
   precondition(data==Data([UInt8(index)]))
  }
  precondition(WorkShelfClipboard.put(urls,pathsOnly:true,on:board))
  precondition(board.string(forType:.string)==urls.map(\.path).joined(separator:"\n"))
  let stamp=board.changeCount
  precondition(!WorkShelfClipboard.put([],pathsOnly:true,on:board))
  precondition(!WorkShelfClipboard.put([urls[0],urls[0]],pathsOnly:false,on:board))
  precondition(board.changeCount==stamp)
  let shelf=NativeWorkShelf(root:root),area=NSScreen.main!.visibleFrame
  let compact=NSRect(x:area.midX-110,y:floor(area.midY)-120,width:220,height:240);shelf.window.setFrame(compact,display:false)
  func publish(_ count:Int,name:String="Public test")throws{try shelf.command(["op":"publish","name":name,"revision":1,"items":(0..<count).map{["id":"asset:\($0)","fileName":"public-\($0).png","fileType":"png"]}])}
  try publish(0);precondition(shelf.capsule.isHidden)
  try publish(1);precondition(!shelf.capsule.isHidden && shelf.capsule.frame.height==28)
  shelf.toggleExpanded();precondition(shelf.window.frame.size==NSSize(width:400,height:207));precondition(!shelf.window.styleMask.contains(.resizable))
  for (count,height) in [(3,310.0),(5,310.0),(7,435.0),(1,207.0),(0,207.0)]{try publish(count);precondition(shelf.window.frame.size==NSSize(width:400,height:height));precondition(abs(shelf.window.frame.midX-compact.midX)<=0.5 && abs(shelf.window.frame.midY-compact.midY)<=0.5)}
  let escape=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:shelf.window.windowNumber,context:nil,characters:"\u{1b}",charactersIgnoringModifiers:"\u{1b}",isARepeat:false,keyCode:53)!
  let sharing=NSSharingServicePicker(items:[root.appendingPathComponent("public.png")]);shelf.sharingPicker=sharing
  _ = shelf.key(escape);precondition(shelf.expanded,"Escape from the system share picker must not collapse its shelf")
  shelf.sharingServicePicker(sharing,didChoose:nil);precondition(shelf.retry.isHidden,"Sharing cancellation is not an autosave failure")
  _ = shelf.key(escape);precondition(shelf.expanded,"The same dismissal event must not reach the underlying presentation")
  let nextSharing=NSSharingServicePicker(items:[root.appendingPathComponent("public.png")]);shelf.sharingEscapeTimestamp=nil;shelf.sharingPicker=nextSharing
  shelf.sharingServicePicker(nextSharing,didChoose:nil)
  let forwardedEscape=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:shelf.window.windowNumber,context:nil,characters:"\u{1b}",charactersIgnoringModifiers:"\u{1b}",isARepeat:false,keyCode:53)!
  _ = shelf.key(forwardedEscape);precondition(shelf.expanded,"AppKit may dismiss its picker before forwarding Escape to the shelf")
  RunLoop.current.run(until:Date().addingTimeInterval(0.35))
  shelf.toggleExpanded();precondition(shelf.window.frame==compact)
  try shelf.command(["op":"metadata","indicatorColor":"#AABBCC","alwaysShowIndicator":true,"currentSpaceOnly":true]);precondition(!shelf.indicator.isHidden);precondition(!shelf.window.collectionBehavior.contains(.canJoinAllSpaces))
  try shelf.command(["op":"metadata","indicatorColor":NSNull(),"alwaysShowIndicator":false,"currentSpaceOnly":false]);precondition(shelf.indicator.isHidden && shelf.window.collectionBehavior.contains(.canJoinAllSpaces))
  try publish(1,name:"Public long scrolling title for the native capsule and fixed chevron inspection")
  shelf.window.orderFrontRegardless();shelf.layout();RunLoop.current.run(until:Date().addingTimeInterval(0.05))
  precondition(shelf.capsule.accessibilityLabel()?.contains("Public long scrolling title")==true)
  func animatedLayers(_ layer:CALayer)->[CALayer]{[layer].filter{!($0.animationKeys() ?? []).isEmpty}+((layer.sublayers ?? []).flatMap{animatedLayers($0)})}
  if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion{precondition(!animatedLayers(shelf.capsule.layer!).isEmpty);RunLoop.current.run(until:Date().addingTimeInterval(4.0));precondition(animatedLayers(shelf.capsule.layer!).contains{abs($0.presentation()?.transform.m41 ?? 0)>0})}
  try shelf.command(["op":"hide"]);precondition(animatedLayers(shelf.capsule.layer!).isEmpty)
  let canvas=WorkShelfAnnotationCanvas(frame:NSRect(x:0,y:0,width:200,height:200));canvas.image=NSImage(size:NSSize(width:80,height:40));let shape=canvas.makeMark(NSPoint(x:20,y:60),NSPoint(x:100,y:100))!;precondition(shape["kind"] as? String=="redact");precondition((shape["x"] as! Double)>=0 && (shape["y"] as! Double)>=0)
  canvas.smart=true;canvas.recognized=[["kind":"redact","x":0.1,"y":0.1,"width":0.5,"height":0.1,"color":"#000000","ocrIndex":0,"text":"PUBLIC 9"]]
  let regions=canvas.accessibilityChildren() ?? [];precondition(regions.count==1,"Recognized text regions must be operable through native accessibility")
  let region=regions[0] as! NSAccessibilityElement;precondition(region.isAccessibilityElement() && region.isAccessibilityEnabled() && region === (canvas.accessibilityChildren()![0] as! NSAccessibilityElement),"Virtual regions must retain stable enabled accessible objects while visible");precondition(region.accessibilityPerformPress() && canvas.marks.count==1);precondition(region.accessibilityPerformPress() && canvas.marks.isEmpty);canvas.undo();precondition(canvas.marks.count==1)
  do {
   let editorShelf=NativeWorkShelf(root:root)
   func changeSource(_ key:String) throws {
    try editorShelf.command(["op":"publish","name":"Masks","revision":4,
      "items":[["id":"asset:edit","fileName":"fixture.png","fileType":"png","imageKey":key]]])
   }
   try changeSource("r1|p1")
   let editor=WorkShelfRedaction(shelf:editorShelf,id:"asset:edit")
   editorShelf.root.addSubview(editor.view)
   editor.canvas.image=NSImage(size:NSSize(width:400,height:240))
   editor.canvas.marks=[shape]
   editor.mode.selectItem(at:1);editor.changeToolMode()
   let firstRead=events.last!
   precondition(firstRead["kind"] as? String=="image-review","Only the reviewed source can provide native text positions")
   let basis=firstRead["basis"] as! [String:Any]
   precondition(basis["revision"] as? Int==4 && basis["imageKeys"] as? [String]==["r1|p1"])
   let positions:[String:Any]=["evidenceId":"ocr:fixture","revision":6,
     "blocks":[["text":"FIXTURE","rect":["x":0.2,"y":0.1,"width":0.3,"height":0.1]]]]
   func answer(_ event:[String:Any],_ value:[String:Any])throws{
    try editorShelf.command(["op":"reply","requestId":event["requestId"]!,"ok":true,"value":value])
   }
   editor.mode.selectItem(at:0);editor.changeToolMode()
   editor.mode.selectItem(at:1);editor.changeToolMode()
   let secondRead=events.last!
   try answer(firstRead,["positions":positions])
   precondition(editor.canvas.recognized.isEmpty,"An older OCR reply must not reactivate stale marks")
   try answer(secondRead,["positions":positions])
   precondition(editor.canvas.recognized.count==1 && editor.canvas.toggleRecognized(0))
   precondition(editor.canvas.marks.count==2)
   editor.save()
   let preview=events.last!,recipe=preview["imageTransform"] as! [String:Any]
   precondition(preview["kind"] as? String=="image-review")
   precondition((recipe["ocr"] as? [String:Any])?["revision"] as? Int==6)
   precondition(!(String(describing:recipe).contains("FIXTURE")))
   try answer(preview,["digest":"not-a-preview"])
   precondition(editor.export.isEnabled && events.last!["requestId"] as? String==preview["requestId"] as? String)
   editor.mode.selectItem(at:0);editor.changeToolMode();editor.undo()
   precondition(editor.canvas.marks.count==1 && editor.canvas.marks[0]["ocrIndex"]==nil && editor.canvas.recognized.isEmpty)
   editor.mode.selectItem(at:1);editor.changeToolMode();try answer(events.last!,[:])
   precondition(!editor.canvas.smart && editor.mode.indexOfSelectedItem==0,"No validated position means manual-only")
   try changeSource("r2|p2")
   let count=events.count;editor.save()
   precondition(events.count==count && editor.status.stringValue.contains("变化"))
   editor.view.removeFromSuperview();editorShelf.retire()
  }
  let markCanvas=WorkShelfAnnotationCanvas(frame:NSRect(x:0,y:0,width:300,height:250));markCanvas.image=NSImage(size:NSSize(width:80,height:40));shelf.root.addSubview(markCanvas)
  func mouse(_ type:NSEvent.EventType,_ point:NSPoint)->NSEvent{NSEvent.mouseEvent(with:type,location:markCanvas.convert(point,to:nil),modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:shelf.window.windowNumber,context:nil,eventNumber:1,clickCount:1,pressure:1)!}
  markCanvas.mouseDown(with:mouse(.leftMouseDown,NSPoint(x:40,y:80)));markCanvas.mouseDragged(with:mouse(.leftMouseDragged,NSPoint(x:110,y:110)));markCanvas.mouseUp(with:mouse(.leftMouseUp,NSPoint(x:110,y:110)));precondition(markCanvas.marks.count==1)
  let initial=markCanvas.marks[0]["x"] as! Double,center=NSPoint(x:markCanvas.markFrame(markCanvas.marks[0]).midX,y:markCanvas.markFrame(markCanvas.marks[0]).midY)
  markCanvas.mouseDown(with:mouse(.leftMouseDown,center));markCanvas.mouseDragged(with:mouse(.leftMouseDragged,NSPoint(x:center.x+20,y:center.y)));markCanvas.mouseUp(with:mouse(.leftMouseUp,NSPoint(x:center.x+20,y:center.y)));precondition((markCanvas.marks[0]["x"] as! Double)>initial);markCanvas.undo();precondition(markCanvas.marks[0]["x"] as! Double==initial);markCanvas.undo();precondition(markCanvas.marks.isEmpty)
  shelf.retire();print("PASS actual AppKit count changes including empty, centered compact relation, no resize chrome, independent indicator/Space settings, overflow animation/hide cancellation and bounded manual annotation. Controlled native path; formal UI separate.")
 }
}
