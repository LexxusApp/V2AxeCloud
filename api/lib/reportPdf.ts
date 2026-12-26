import PDFDocument from'pdfkit';
import path from'node:path';
import{ReportError}from'../../lib/reports.js';
import{reportText,type ReportModel,type ReportSection}from'./reportData.js';

/** Self-contained: embedded Inter and the existing AxéCloud trident, all local. */
export async function renderReportPdf(model:ReportModel,now=new Date()):Promise<Buffer>{
 const doc=new PDFDocument({size:'A4',layout:model.landscape?'landscape':'portrait',margin:38,bufferPages:true,autoFirstPage:false,info:{Title:model.title,Author:'AxéCloud',Subject:model.reserved?'Uso reservado ao titular':'Documento da casa',CreationDate:now}});
 const chunks:Buffer[]=[];const done=new Promise<Buffer>((resolve,reject)=>{doc.on('data',b=>chunks.push(b));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 doc.registerFont('Inter',path.resolve('api/assets/reports/Inter-Regular.ttf'));doc.registerFont('InterSemi',path.resolve('api/assets/reports/Inter-SemiBold.ttf'));
 const margin=38,ink='#183c2c',gold='#ad7e24',muted='#6b786f',line='#dde5de',trident=path.resolve('api/assets/reports/axecloud-trident.png');let y=0,pageCount=0;
 const contentWidth=()=>doc.page.width-margin*2,bottom=()=>doc.page.height-66;
 function text(value:unknown,x:number,at:number,width:number,size=9,bold=false,color=ink){doc.font(bold?'InterSemi':'Inter').fontSize(size).fillColor(color).text(reportText(value),x,at,{width,lineBreak:false});}
 const stamp=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(now);
 function brand(x:number,at:number,scale=1){
  doc.image(trident,x,at,{width:19*scale,height:28*scale});
  const size=21*scale,wordX=x+26*scale,wordY=at+3*scale;
  doc.font('InterSemi').fontSize(size);const axeWidth=doc.widthOfString('Axé'),cloudWidth=doc.widthOfString('Cloud');
  text('Axé',wordX,wordY,axeWidth+1,size,true,ink);text('Cloud',wordX+axeWidth,wordY,cloudWidth+1,size,true,gold);
  return 26*scale+axeWidth+cloudWidth;
 }
 function page(){if(++pageCount>500)throw new ReportError(413,'O documento ficou muito extenso. Reduza os filtros ou o período.');doc.addPage();
  brand(margin,34);text('Gestão de Terreiros',margin+26,65,145,8,false,muted);
  const houseX=margin+180,houseWidth=contentWidth()-180;let houseY=34;
  for(const value of wrap(model.house,houseWidth,14)){text(value,houseX,houseY,houseWidth,14,true);houseY+=19;}
  houseY+=5;for(const detail of model.houseDetails||[])for(const value of wrap(detail,houseWidth,8.5)){text(value,houseX,houseY,houseWidth,8.5,false,muted);houseY+=13;}
  const rule=Math.max(88,houseY+12);doc.moveTo(margin,rule).lineTo(doc.page.width-margin,rule).lineWidth(.7).strokeColor(line).stroke();doc.moveTo(margin,rule).lineTo(margin+42,rule).lineWidth(2).strokeColor(gold).stroke();
  text(model.title,margin,rule+17,contentWidth(),18,true);y=rule+46;
  for(const value of wrap(model.subtitle,contentWidth(),9)){text(value,margin,y,contentWidth(),9,false,muted);y+=13;}
  text(`Emissão: ${stamp} · Horário de Brasília${model.reserved?' · USO RESERVADO AO TITULAR':''}`,margin,y+3,contentWidth(),8,false,muted);y+=31;
  if(y>bottom()-100)throw new ReportError(413,'Os dados de identificação da casa estão muito extensos. Revise o cadastro antes de gerar o documento.');
 }
 function wrap(raw:string,width:number,size:number){doc.font('Inter').fontSize(size);const lines:string[]=[];for(const paragraph of reportText(raw).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){if(!word)continue;if(doc.widthOfString((line?line+' ':'')+word)<=width){line+=(line?' ':'')+word;continue;}if(line)lines.push(line);line='';let part='';for(const char of word){if(part&&doc.widthOfString(part+char)>width){lines.push(part);part='';}part+=char;}line=part;}lines.push(line);}return lines.length?lines:[''];}
 function table(section:ReportSection){if(bottom()-y<75)page();const total=section.widths.reduce((a,b)=>a+b,0),widths=section.widths.map(w=>w/total*contentWidth());
  function heading(continued=false){text(section.title+(continued?' (continuação)':''),margin,y,contentWidth(),11,true);y+=24;let x=margin;doc.rect(margin,y,contentWidth(),26).fill('#edf3e8');section.headers.forEach((h,i)=>{text(h,x+7,y+8,widths[i]-14,8,true);x+=widths[i];});y+=30;}
  heading();const rows=section.rows.length?section.rows:[['Nenhum registro nesta seleção.',...section.headers.slice(1).map(()=>'')]];
  for(const [rowIndex,row] of rows.entries()){const lines=section.headers.map((_,i)=>wrap(row[i]||'',widths[i]-14,9));const length=Math.max(...lines.map(a=>a.length));let offset=0;
   while(offset<length){let fit=Math.floor((bottom()-y-12)/14);if(fit<1){page();heading(true);fit=Math.floor((bottom()-y-12)/14);}const count=Math.min(length-offset,fit);let x=margin;
    if(rowIndex%2===1)doc.rect(margin,y-2,contentWidth(),count*14+12).fill('#f7f9f6');
    lines.forEach((cell,i)=>{cell.slice(offset,offset+count).forEach((value,n)=>text(value,x+7,y+5+n*14,widths[i]-14,9));x+=widths[i];});y+=count*14+12;doc.moveTo(margin,y-2).lineTo(doc.page.width-margin,y-2).strokeColor(line).lineWidth(.5).stroke();offset+=count;if(offset<length){page();heading(true);}
   }
  }y+=20;
 }
 try{page();for(const section of model.sections)table(section);const range=doc.bufferedPageRange();for(let index=range.start;index<range.start+range.count;index++){
  doc.switchToPage(index);doc.page.margins.bottom=0;const at=doc.page.height-34;
  doc.moveTo(margin,at-12).lineTo(doc.page.width-margin,at-12).lineWidth(.5).strokeColor(line).stroke();
  doc.save().opacity(.72);const brandWidth=brand(margin,at,.48);text('Gestão de Terreiros',margin+brandWidth+9,at+3,110,7.5,false,muted);doc.restore();
  const pagination=`${model.reserved?'Reservado ao titular · ':''}Página ${index+1} de ${range.count}`;doc.font('Inter').fontSize(7.5);const pageWidth=doc.widthOfString(pagination);text(pagination,doc.page.width-margin-pageWidth,at+3,pageWidth+1,7.5,false,muted);
 }doc.end();return await done;}catch(error){doc.destroy(error as Error);await done.catch(()=>{});throw error;}
}
