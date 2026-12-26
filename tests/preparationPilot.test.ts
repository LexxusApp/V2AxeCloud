import test from "node:test";
import assert from "node:assert/strict";
import {buildCatalog,canPrepare,consolidate,preparationPilot} from "../design-systems/menu-local-20261029/preparationModel";
import type {LocalInventory} from "../design-systems/menu-local-20261029/inventory";

test("preparo só para o titular do terreiro de teste",()=>{
  const owner={userId:preparationPilot,tenantId:preparationPilot,profile:{}};
  assert.equal(canPrepare(owner),true);
  assert.equal(canPrepare({...owner,userId:"outro"}),false);
  assert.equal(canPrepare({...owner,tenantId:"outra"}),false);
  assert.equal(canPrepare({...owner,profile:{is_co_admin:true}}),false);
});

const inventory:LocalInventory={
  items:[{id:"1",category:"Rituais",name:"Milho",unit:"kg",quantity:2000,minimum:3000,location:"",notes:""}],
  reserved:{"1":500},movements:[]
};
test("soma por item, desconta o saldo livre uma vez e exclui o que o filho traz",()=>{
  const products=buildCatalog(inventory,[]);
  const [row]=consolidate(products,[
    {name:"A",lines:[{item:"1",qty:1.7,own:false}]},
    {name:"B",lines:[{item:"1",qty:0.4,own:false},{item:"1",qty:3,own:true}]}
  ]);
  assert.deepEqual([row.need,row.stock,row.buy],[2.1,1.5,0.6]);
  assert.equal(inventory.items[0].quantity,2000);
});
test("itens avulsos ou arquivados não recebem saldo pelo nome",()=>{
  const item={id:"avulso:1",name:"Milho",category:2,unit:"kg" as const,qty:1,own:false};
  const products=buildCatalog(inventory,[{conteudo:[item]}]);
  assert.deepEqual(products.map(p=>p.stock),[1.5,0]);
  assert.throws(()=>buildCatalog(inventory,[{conteudo:[{...item,id:"1",unit:"un."}]}]));
  assert.equal(buildCatalog({...inventory,reserved:{"1":3000}},[])[0].stock,0);
});

