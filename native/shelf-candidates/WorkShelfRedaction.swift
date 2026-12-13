import AppKit

final class WorkShelfTextRegion:NSAccessibilityElement {
    weak var canvas:WorkShelfAnnotationCanvas?
    let index:Int
    init(canvas:WorkShelfAnnotationCanvas,index:Int){self.canvas=canvas;self.index=index;super.init();setAccessibilityElement(true);setAccessibilityEnabled(true);setAccessibilityRole(.button);setAccessibilityParent(canvas)}
    override func accessibilityLabel()->String?{guard let canvas,canvas.recognized.indices.contains(index) else{return nil};let mark=canvas.recognized[index];return "切换文字遮挡：\(mark["text"] as? String ?? "文字区域 \(index+1)")"}
    override func accessibilityFrame()->NSRect{guard let canvas,canvas.recognized.indices.contains(index),let window=canvas.window else{return .zero};let mark=canvas.recognized[index];return window.convertToScreen(canvas.convert(canvas.markFrame(mark),to:nil))}
    override func accessibilityPerformPress()->Bool{canvas?.toggleRecognized(index) ?? false}
}

final class WorkShelfAnnotationCanvas:NSView {
    var image:NSImage?
    var marks:[[String:Any]]=[]
    var recognized:[[String:Any]]=[] {didSet{regions=recognized.indices.map{WorkShelfTextRegion(canvas:self,index:$0)};NSAccessibility.post(element:self,notification:.layoutChanged)}}
    private var regions:[WorkShelfTextRegion]=[]
    var history:[[[String:Any]]]=[]
    var locked=false
    var selectedIndex:Int?
    func resetRecognition(){
        marks.removeAll{$0["ocrIndex"] != nil}
        recognized=[]
        history=history.map{$0.filter{$0["ocrIndex"]==nil}}
        selectedIndex=nil
        adjusting=false
        start=nil
        initialMark=nil
        current=nil
        needsDisplay=true
    }
    var adjusting=false,resizing=false
    var initialMark:[String:Any]?
    var smart=false {didSet{NSAccessibility.post(element:self,notification:.layoutChanged)}}
    var color="#000000"
    var start:NSPoint?,current:NSPoint?
    override var isFlipped:Bool{true}
    override var acceptsFirstResponder:Bool{true}
    override func isAccessibilityElement()->Bool{true}
    override func accessibilityRole()->NSAccessibility.Role?{.group}
    override func accessibilityLabel()->String?{"遮挡图像画布"}
    override func accessibilityChildren()->[Any]?{smart ? regions:[]}
    var imageFrame:NSRect{guard let image else{return .zero};return workShelfImageRect(image,in:bounds.insetBy(dx:12,dy:12))}
    override func draw(_ dirtyRect:NSRect){
        guard let image else{return};let rect=imageFrame;image.draw(in:rect,from:.zero,operation:.sourceOver,fraction:1,respectFlipped:true,hints:nil)
        if smart{for mark in recognized{var outline=mark;outline["kind"]="outline";outline["color"]="#478BFF";drawMark(outline,rect:rect)}}
        for mark in marks{drawMark(mark,rect:rect)}
        if let selectedIndex,marks.indices.contains(selectedIndex){let frame=markFrame(marks[selectedIndex]);NSColor.controlAccentColor.setStroke();let border=NSBezierPath(rect:frame);border.lineWidth=1;border.stroke();NSColor.controlAccentColor.setFill();NSRect(x:frame.maxX-4,y:frame.maxY-4,width:8,height:8).fill()}
        if !adjusting,let start,let current,let mark=makeMark(start,current){drawMark(mark,rect:rect)}
    }
    func drawMark(_ mark:[String:Any],rect:NSRect){
        guard let x=mark["x"] as? Double,let y=mark["y"] as? Double,let w=mark["width"] as? Double,let h=mark["height"] as? Double else{return}
        let frame=NSRect(x:rect.minX+x*rect.width,y:rect.minY+y*rect.height,width:w*rect.width,height:h*rect.height),color=WorkShelfColorSelection(hex:mark["color"] as? String ?? "#000000").color
        color.set();let path=NSBezierPath(rect:frame);if mark["kind"] as? String=="outline"{path.lineWidth=1;path.stroke()}else{path.fill()}
    }
    func makeMark(_ a:NSPoint,_ b:NSPoint)->[String:Any]?{
        let rect=imageFrame;guard rect.width>0,rect.height>0 else{return nil}
        let x=min(1,max(0,(min(a.x,b.x)-rect.minX)/rect.width)),y=min(1,max(0,(min(a.y,b.y)-rect.minY)/rect.height)),width=min(1-x,abs(b.x-a.x)/rect.width),height=min(1-y,abs(b.y-a.y)/rect.height)
        guard width>0.002,height>0.002 else{return nil}
        let value:[String:Any]=["kind":"redact","x":Double(x),"y":Double(y),"width":Double(width),"height":Double(height),"color":color];return value
    }
    func markFrame(_ mark:[String:Any])->NSRect{let r=imageFrame;return NSRect(x:r.minX+(mark["x"] as? Double ?? 0)*r.width,y:r.minY+(mark["y"] as? Double ?? 0)*r.height,width:(mark["width"] as? Double ?? 0)*r.width,height:(mark["height"] as? Double ?? 0)*r.height)}
    func saveUndo(){history.append(marks);if history.count>100{history.removeFirst()}}
    @discardableResult func toggleRecognized(_ index:Int)->Bool{
        guard !locked,smart,recognized.indices.contains(index) else{return false};let mark=recognized[index]
        if let existing=marks.firstIndex(where:{($0["ocrIndex"] as? Int)==(mark["ocrIndex"] as? Int)}){saveUndo();marks.remove(at:existing)}else{guard marks.count<100 else{return false};saveUndo();marks.append(mark)}
        needsDisplay=true;return true
    }
    func undo(){guard !locked,let previous=history.popLast() else{return};marks=previous;selectedIndex=nil;needsDisplay=true}
    override func keyDown(with event:NSEvent){guard !locked else{return};if event.keyCode==51,let selectedIndex,marks.indices.contains(selectedIndex){saveUndo();marks.remove(at:selectedIndex);self.selectedIndex=nil;needsDisplay=true}else{super.keyDown(with:event)}}
    override func mouseDown(with event:NSEvent){
        guard !locked else{return}
        let point=convert(event.locationInWindow,from:nil);guard imageFrame.contains(point) else{return};window?.makeFirstResponder(self)
        start=point;current=point;adjusting=false;initialMark=nil
        if smart {
            if let index=recognized.firstIndex(where:{markFrame($0).contains(point)}){toggleRecognized(index)}
            return
        }
        if let index=marks.indices.reversed().first(where:{markFrame(marks[$0]).insetBy(dx:-5,dy:-5).contains(point)}){
            saveUndo();selectedIndex=index;initialMark=marks[index];adjusting=true;let frame=markFrame(marks[index]);resizing=hypot(point.x-frame.maxX,point.y-frame.maxY)<12
        }else{selectedIndex=nil;if marks.count>=100{start=nil;return};saveUndo()}
        needsDisplay=true
    }
    override func mouseDragged(with event:NSEvent){
        guard let start else{return};let point=convert(event.locationInWindow,from:nil);current=point
        if adjusting,let selectedIndex,let initialMark{
            let r=imageFrame,dx=(point.x-start.x)/r.width,dy=(point.y-start.y)/r.height
            var mark=initialMark;let x=initialMark["x"] as! Double,y=initialMark["y"] as! Double,w=initialMark["width"] as! Double,h=initialMark["height"] as! Double
            if resizing{mark["width"]=max(0.002,min(1-x,w+dx));mark["height"]=max(0.002,min(1-y,h+dy))}else{mark["x"]=max(0,min(1-w,x+dx));mark["y"]=max(0,min(1-h,y+dy))};marks[selectedIndex]=mark
        };needsDisplay=true
    }
    override func mouseUp(with event:NSEvent){
        if let start {
            let point=convert(event.locationInWindow,from:nil)
            if smart,hypot(point.x-start.x,point.y-start.y)>4{saveUndo();let selection=NSRect(x:min(start.x,point.x),y:min(start.y,point.y),width:abs(point.x-start.x),height:abs(point.y-start.y));for mark in recognized where markFrame(mark).intersects(selection){if marks.count<100 && !marks.contains(where:{($0["ocrIndex"] as? Int)==(mark["ocrIndex"] as? Int)}){marks.append(mark)}}}
            else if !smart,!adjusting,let mark=makeMark(start,point){marks.append(mark);selectedIndex=marks.count-1}
        }
        start=nil;current=nil;adjusting=false;initialMark=nil;needsDisplay=true
    }
}
struct WorkShelfImageBasis {
    let ids:[String], revision:Int, imageKeys:[String]
    init(_ shelf:NativeWorkShelf,_ ids:[String]) {
        self.ids=ids
        revision=shelf.revision
        imageKeys=ids.map { id in shelf.items.first(where:{$0.id==id})?.imageKey ?? "" }
    }
    var payload:[String:Any]{["revision":revision,"imageKeys":imageKeys]}
    func matches(_ shelf:NativeWorkShelf)->Bool {
        guard !shelf.frozen,!shelf.retired,revision==shelf.revision else{return false}
        return zip(ids,imageKeys).allSatisfy { id,key in
            shelf.items.contains{$0.id==id && $0.available && $0.imageKey==key}
        }
    }
}

final class WorkShelfRedaction:NSViewController {
    weak var shelf:NativeWorkShelf?
    let basis:WorkShelfImageBasis
    var evidence:[String:Any]?
    let id:String,canvas=WorkShelfAnnotationCanvas(),status=NSTextField(labelWithString:"拖动绘制；仅导出独立副本，素材笔记和原件保持。")
    let mode=NSPopUpButton(),export=NSButton(title:"导出 PNG 副本…",target:nil,action:nil)
    var generation=UUID()
    init(shelf:NativeWorkShelf,id:String){self.shelf=shelf;self.id=id;basis=WorkShelfImageBasis(shelf,[id]);super.init(nibName:nil,bundle:nil)}
    required init?(coder:NSCoder){nil}
    override func loadView(){
        view=NSView(frame:NSRect(x:0,y:0,width:600,height:500));canvas.frame=NSRect(x:12,y:80,width:576,height:350);canvas.image=shelf?.items.first(where:{$0.id==id})?.image;view.addSubview(canvas)
        mode.frame=NSRect(x:12,y:445,width:125,height:28);mode.addItems(withTitles:["手动遮挡","智能遮挡 · OCR"]);mode.target=self;mode.action=#selector(changeToolMode);view.addSubview(mode)
        let undo=NSButton(title:"撤销",target:self,action:#selector(undo));undo.frame=NSRect(x:384,y:445,width:85,height:28);view.addSubview(undo)
        let color=NSColorWell(frame:NSRect(x:478,y:445,width:100,height:28));color.color = .black;color.target=self;color.action=#selector(setAnnotationColor(_:));color.setAccessibilityLabel("遮挡颜色");view.addSubview(color)
        status.frame=NSRect(x:12,y:50,width:576,height:25);view.addSubview(status)
        export.frame=NSRect(x:12,y:10,width:180,height:30);export.target=self;export.action=#selector(save);view.addSubview(export)
        let cancel=NSButton(title:"取消编辑",target:self,action:#selector(close));cancel.frame=NSRect(x:390,y:10,width:190,height:30);view.addSubview(cancel)
    }
    override func viewDidDisappear(){super.viewDidDisappear();generation=UUID();if !export.isEnabled{shelf?.action("cancel",presentsReply:true,completion:{_ in})}}
    func current(_ token:UUID)->Bool{
        guard generation==token,view.window != nil,let shelf else{return false}
        guard basis.matches(shelf),canvas.image != nil else{
            status.stringValue="素材或工作集在编辑期间发生变化，请重新打开核对。"
            setBusy(false)
            return false
        }
        return true
    }
    func setBusy(_ value:Bool){
        export.isEnabled = !value
        mode.isEnabled = !value
        canvas.locked=value
    }
    @objc func changeToolMode(){
        guard export.isEnabled else{return}
        let token=UUID()
        generation=token
        evidence=nil
        canvas.resetRecognition()
        canvas.smart=mode.indexOfSelectedItem==1
        guard canvas.smart else{
            status.stringValue="已移除文字定位标记，可手动遮挡。"
            return
        }
        guard current(token) else{return}
        status.stringValue="正在核对当前预览的文字位置…"
        let recipe:[String:Any]=["format":"png","quality":100,"stripMetadata":true]
        shelf?.action("image-review",["assetId":id,"basis":basis.payload,"imageTransform":recipe],presentsReply:true){[weak self] reply in
            guard let self,self.current(token),self.canvas.smart else{return}
            guard reply["ok"] as? Bool==true,let value=reply["value"] as? [String:Any],
                let positions=value["positions"] as? [String:Any],
                let evidenceId=positions["evidenceId"] as? String,let revision=positions["revision"] as? Int,
                let blocks=positions["blocks"] as? [[String:Any]],!blocks.isEmpty else{
                self.canvas.smart=false
                self.mode.selectItem(at:0)
                self.status.stringValue=reply["message"] as? String ?? "没有当前可核对的文字位置，请手动遮挡。"
                return
            }
            self.evidence=["evidenceId":evidenceId,"revision":revision]
            self.canvas.recognized=blocks.enumerated().compactMap{index,block in
                guard let rect=block["rect"] as? [String:Double] else{return nil}
                var mark:[String:Any]=rect
                mark["kind"]="redact"
                mark["color"]=self.canvas.color
                mark["ocrIndex"]=index
                mark["text"]=block["text"] as? String ?? ""
                return mark
            }
            self.canvas.needsDisplay=true
            self.status.stringValue="核对蓝框后选择文字区域。每份副本最多遮挡 100 处。"
        }
    }
    @objc func setAnnotationColor(_ sender:NSColorWell){guard export.isEnabled,let c=sender.color.usingColorSpace(.sRGB) else{return};canvas.color=String(format:"#%02X%02X%02X",Int(c.redComponent*255),Int(c.greenComponent*255),Int(c.blueComponent*255));for index in canvas.recognized.indices{canvas.recognized[index]["color"]=canvas.color}}
    @objc func undo(){canvas.undo()}
    @objc func close(){generation=UUID();if shelf?.tools?.contentViewController === self{shelf?.tools?.close()}}
    @objc func save(){
        guard export.isEnabled,current(generation) else{return}
        guard !canvas.marks.isEmpty else{status.stringValue="请先绘制至少一项标注。";return}
        var transform:[String:Any]=["format":"png","quality":100,"stripMetadata":true,
            "annotations":canvas.marks.map{mark in mark.filter{key,_ in key != "text" && key != "ocrIndex"}}]
        if canvas.marks.contains(where:{$0["ocrIndex"] != nil}){
            guard canvas.smart,let evidence else{status.stringValue="文字位置未确认，请重新选择。";return}
            transform["ocr"]=evidence
        }
        let token=UUID()
        generation=token
        setBusy(true)
        status.stringValue="正在预览遮挡结果…"
        shelf?.action("image-review",["assetId":id,"basis":basis.payload,"imageTransform":transform],presentsReply:true){[weak self] reply in
            guard let self,self.current(token) else{return}
            guard reply["ok"] as? Bool==true,let value=reply["value"] as? [String:Any],
                  let digest=value["digest"] as? String,digest.count==64,
                  let result=value["image"] as? [String:Any],let width=result["width"] as? Int,let height=result["height"] as? Int,
                  let encoded=value["outputPng"] as? String,let data=Data(base64Encoded:encoded),let image=NSImage(data:data),image.isValid else{
                self.setBusy(false)
                self.status.stringValue=reply["message"] as? String ?? "无法核对遮挡结果，请调整后再预览。"
                return
            }
            let alert=NSAlert()
            alert.messageText="核对 PNG 副本 · \(width) × \(height)"
            alert.informativeText="已按原图方向覆盖选区像素并移除元数据。请检查遗漏和边缘。"
            let picture=NSImageView(frame:NSRect(x:0,y:0,width:480,height:300))
            picture.imageScaling = .scaleProportionallyUpOrDown
            picture.image=image
            picture.setAccessibilityLabel("处理结果预览")
            alert.accessoryView=picture
            alert.addButton(withTitle:"选择导出位置…")
            alert.addButton(withTitle:"返回编辑")
            guard alert.runModal() == .alertFirstButtonReturn else{
                self.setBusy(false);self.status.stringValue="继续核对遮挡范围。";return
            }
            guard self.current(token) else{return}
            let panel=NSSavePanel()
            panel.nameFieldStringValue="标注副本.png"
            panel.allowedContentTypes=[.png]
            guard panel.runModal() == .OK,let destination=panel.url else{
                self.setBusy(false);self.status.stringValue="已取消导出，当前标记保留。";return
            }
            guard self.current(token) else{return}
            self.write(transform,digest:digest,token:token,destination:destination)
        }
    }
    private func write(_ transform:[String:Any],digest:String,token:UUID,destination:URL){
        let request:[String:Any]=["assetIds":[id],"handoffKind":"processed-image","imageTransform":transform,
            "basis":basis.payload,"reviewDigest":digest]
        status.stringValue="正在核对来源与副本…"
        shelf?.action("handoff",request,presentsReply:true){[weak self] reply in
            guard let self,self.current(token) else{return}
            guard reply["ok"] as? Bool==true,let records=reply["receipts"] as? [[String:String]],records.count==1,
                  records[0]["assetId"]==self.id,let receipt=records[0]["id"] else{
                self.setBusy(false)
                self.status.stringValue=reply["message"] as? String ?? "副本未确认，原标记保留。"
                return
            }
            let copy:[String:Any]=["id":receipt,"operation":"copy","destination":destination.path,"basis":self.basis.payload]
            self.shelf?.action("file-action",copy,presentsReply:true){[weak self] reply in
                guard let self,self.generation==token else{return}
                self.setBusy(false)
                self.status.stringValue=reply["message"] as? String ?? "副本导出结果未确认，请核对目的文件。"
            }
        }
    }
}
