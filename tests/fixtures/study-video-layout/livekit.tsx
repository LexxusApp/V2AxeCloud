import React,{useMemo,useState} from 'react';import {Track,ConnectionState} from 'livekit-client';
const count=Number(new URLSearchParams(location.search).get('people')||1),share=new URLSearchParams(location.search).has('screen');
const people=Array.from({length:count},(_,i)=>({identity:'person-'+i,name:'Participante '+(i+1),isLocal:i===0,isMicrophoneEnabled:false}));
const room={disconnect:async()=>{}};
export function LiveKitRoom({children,...props}){return <div className={props.className}>{children}</div>}
export const RoomAudioRenderer=()=>null;
export function VideoTrack(){return <video/>}
export const useConnectionState=()=>ConnectionState.Connected;
export const useRoomContext=()=>room;
export const useParticipants=()=>people;
export const useSpeakingParticipants=()=>[];
export const useStartAudio=()=>({canPlayAudio:!new URLSearchParams(location.search).has('unlock'),mergedProps:{}});
export const useLocalParticipant=()=>({isMicrophoneEnabled:false,isScreenShareEnabled:share,isCameraEnabled:false,localParticipant:{setMicrophoneEnabled:async()=>{},setCameraEnabled:async()=>{},setScreenShareEnabled:async()=>{}}});
export function useTracks(){return useMemo(()=>[...people.map(participant=>({source:Track.Source.Camera,participant})),...(share?[{source:Track.Source.ScreenShare,participant:people[0],publication:{isMuted:false}}]:[])],[])}
export function useChat(){return {chatMessages:Array.from({length:30},(_,i)=>({id:String(i),timestamp:Date.now(),from:{name:'Membro'},message:'Mensagem de estudo '+i})),send:async()=>{},isSending:false}}
