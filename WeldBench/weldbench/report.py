"""Printable, source-versioned seam assessment report."""
from io import BytesIO
from xml.sax.saxutils import escape
from collections import Counter
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.graphics.shapes import Drawing, PolyLine, String, Line

pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
LABELS={'review':'待复核','suspect':'疑似变化','within':'阈值内','error':'无法分析'}

def report(p,b):
    out=BytesIO();styles=getSampleStyleSheet()
    styles.add(ParagraphStyle(name='CN',fontName='STSong-Light',fontSize=10,leading=16,spaceAfter=8,wordWrap='CJK'))
    styles.add(ParagraphStyle(name='CNTitle',parent=styles['CN'],fontSize=21,leading=28,spaceAfter=18))
    def para(text):return Paragraph(escape(str(text)),styles['CN'])
    content=[Paragraph('WeldBench 焊接工艺变化分析报告',styles['CNTitle']),para(p['name']),
        para(f"配置版本 v{b['version']} | 开始 {b['started']} | 状态 {b['status']} | {b['done']}/{b['total']}"),
        para('基准样本：'+'；'.join(p.get('references',[p['reference']]))),para('根线配置来源：'+p.get('configurationReference',p['reference'])),para('实测：'+'；'.join(p['folders'])),
        para('结果用于潜在变化筛查，不作工艺归因或自动合格判定。尺寸与坐标未确认、覆盖不足、配准失败均列为待复核。阈值内仅代表当前样本和筛查规则。')]
    content.append(para('范围规则：'+('各焊缝起止行内连续分析，XML分段仅供选择边界。' if b.get('rangeMode')=='continuous' else '历史分段规则，按当时XML分段与起止范围求交。')))
    counts=Counter(r['state'] for r in b['results'])
    if len(p.get('references',[]))>1:content += [para('参考型面为配准后的有效样本平均值；5%–95%区间为经验样本波动，非总体置信区间。筛查阈值用于超出区间的偏差。二维强度图同样取对齐后的有效样本平均值。')]
    content += [para('结果总览：'+' / '.join(f'{LABELS[k]} {counts[k]}' for k in LABELS))]
    rows=[[para(x) for x in ['焊缝 / 实测','状态','焊缝 P95','左 / 右板材 P95']]]
    for r in b['results']:
        m=r.get('metrics',{})
        def val(k):
            x=m.get(k,{}).get('p95');return '—' if x is None else f'{x:.3f}'
        rows.append([para(r['label']+' / '+r['runName']),para(LABELS[r['state']]),para(val('weld')),para(val('left')+' / '+val('right'))])
    table=Table(rows,colWidths=[240,65,75,115],repeatRows=1)
    table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e7f2f1')),('VALIGN',(0,0),(-1,-1),'TOP'),('LINEBELOW',(0,0),(-1,-1),.3,colors.HexColor('#dce4e9')),('LEFTPADDING',(0,0),(-1,-1),8)]));content.append(table)
    # Every result remains traceable; diagnostic and largest deviations appear first.
    ordered=sorted(b['results'],key=lambda r:r.get('metrics',{}).get('weld',{}).get('p95') or 0,reverse=True)
    for r in ordered:
        s=next(s for s in b['snapshot'] if s['id']==r['seam'])
        content += [PageBreak(),para(r['label']+' / '+r['runName']),para('状态：'+LABELS[r['state']]),para('诊断：'+'；'.join(r['reasons']) if r['reasons'] else '诊断：当前筛查条件满足'),
            para(f"范围 {s['first']}–{s['last']}；根线起始行 {s['rootStart']}；焊缝 ±{s['half']} mm；板材 {s['inner']}–{s['outer']} mm；配准 {s['align']}；TIFF 零偏 {s['offset']}"),
            para(f"焊缝 / 板材 P95 筛查阈值 {s['threshold']} / {s['plateThreshold']} mm；坐标人工确认：{s['coordinateConfirmed']}"),
            para('沿焊缝位置的行内高度差中位数（mm）')]
        baseline=r.get('baseline')
        content.append(para('分析范围：'+('起止行之间连续分析；XML分段仅供选取边界。' if s.get('rangeMode','segments')=='continuous' else '历史分段规则：起止范围与XML分段求交。')))
        correction=s.get('rootCorrections',[])
        content.append(para('根线：'+(f"项目校正，{len(correction)}个控制点，最大横向修正{max(abs(p[1]) for p in correction):.3f} mm；原始根线文件保留" if correction else '原始根线，未校正')))
        if baseline:
            content.append(para(f"可靠参考样本 {baseline['usable']}/{baseline['requested']}；{baseline['method']}"))
            for item in baseline['rejected']:content.append(para('未纳入参考：'+item['path']+'；'+item['reason']))
        if r.get('excessMetrics'):
            content.append(para('超出参考波动区间的绝对偏差P95（mm）：'+' / '.join(('—' if r['excessMetrics'][key]['p95'] is None else format(r['excessMetrics'][key]['p95'],'.3f')) for key in ('weld','left','right'))))
        curves=r.get('curves',{});values=[v for k in ('weld','left','right','envelopeExcess') for v in curves.get(k,[]) if v is not None]
        if values:
            drawing=Drawing(490,180);lo=min(min(values),0);hi=max(max(values),.001);span=max(hi-lo,.01)
            drawing.add(Line(30,25,480,25,strokeColor=colors.grey));drawing.add(String(2,155,f'{hi:.2f}',fontSize=8));drawing.add(String(2,25,f'{lo:.2f}',fontSize=8))
            for key,color in [('weld','#008d84'),('left','#6485c4'),('right','#b48856'),('envelopeExcess','#d64e42')]:
                curve=curves.get(key,[]);points=[]
                def flush():
                    if len(points)>=4:drawing.add(PolyLine(points[:],strokeColor=colors.HexColor(color),strokeWidth=1))
                for i,v in enumerate(curve):
                    if v is None:flush();points=[]
                    else:points += [30+450*i/max(len(curve)-1,1),25+130*(v-lo)/span]
                flush()
            drawing.add(String(30,5,'Scan position (mm)',fontSize=8));drawing.add(String(390,5,f"{(len(curve)-1)*r['scales'][1]:.2f}",fontSize=8));content.append(drawing)
            content.append(para('绿色：焊缝；蓝色：左板材；棕色：右板材；红色（如有）：超出参考区间偏差。空段无有效数据。'))
        else:content.append(para('无有效曲线。'))
        reviews=b.get('reviews',{}).get(r['seam']+':'+r['run'],[])
        if reviews:
            conclusion={'open':'待继续复核','confirmed-change':'人工确认存在变化','no-change':'人工未发现明显变化','data-issue':'数据 / 配准问题'}
            for review in reviews:
                content += [para(f"人工复核 {review['at']}：{conclusion[review['conclusion']]}"),para(review['note'])]
            content.append(para('人工意见单独记录，原自动筛查状态与测量结果保留。'))
        else:content.append(para('复核意见：____________________________________________'))
    excluded=[s for s in b['snapshot'] if s['status']=='excluded']
    if excluded:
        content += [PageBreak(),para('明确排除的焊缝')]
        content += [para(s['label']+'：'+s['reason']) for s in excluded]
    def page(c,doc):
        c.setFont('STSong-Light',9);c.setFillColor(colors.grey);c.drawString(42,25,f'WeldBench | v{b["version"]} | {doc.page}')
    SimpleDocTemplate(out,pagesize=(595,842),leftMargin=45,rightMargin=45,topMargin=42,bottomMargin=45,title=p['name'],author='WeldBench').build(content,onFirstPage=page,onLaterPages=page)
    return out.getvalue()
